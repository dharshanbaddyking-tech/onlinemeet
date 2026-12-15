import json
from asgiref.sync import async_to_sync
from channels.layers import get_channel_layer
from django.conf import settings
from django.contrib import messages
from django.contrib.auth.decorators import login_required
from django.http import JsonResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.urls import reverse
from django.utils import timezone
from django.views.decorators.http import require_POST
from collaboration.models import Message, SharedFile
from .forms import CreateMeetingForm, JoinMeetingForm
from .models import Meeting, MeetingHistory, Participant, generate_meeting_code


def landing_view(request):
    return render(request, 'meetings/landing.html')


@login_required
def dashboard_view(request):
    hosted_meetings = Meeting.objects.filter(host=request.user).order_by('-created_at')[:6]
    history = (
        MeetingHistory.objects.filter(user=request.user)
        .select_related('meeting', 'meeting__host')
        .order_by('-joined_at')[:10]
    )
    active_meetings_count = Meeting.objects.filter(host=request.user, is_active=True).count()
    total_attended = MeetingHistory.objects.filter(user=request.user).count()

    return render(request, 'meetings/dashboard.html', {
        'hosted_meetings': hosted_meetings,
        'history': history,
        'active_meetings_count': active_meetings_count,
        'total_attended': total_attended,
    })


@login_required
def create_meeting_view(request):
    preview_code = request.POST.get('meeting_id') or generate_meeting_code()
    while Meeting.objects.filter(meeting_id=preview_code).exists():
        preview_code = generate_meeting_code()

    if request.method == 'POST':
        form = CreateMeetingForm(request.POST)
        if form.is_valid():
            meeting = form.save(commit=False)
            meeting.host = request.user
            meeting.meeting_id = preview_code
            meeting.save()
            messages.success(request, f'Meeting "{meeting.title}" created.')
            return redirect('meetings:room', meeting_id=meeting.meeting_id)
    else:
        form = CreateMeetingForm()

    invite_url = request.build_absolute_uri(
        reverse('meetings:room', kwargs={'meeting_id': preview_code})
    )
    return render(request, 'meetings/create_meeting.html', {
        'form': form,
        'preview_code': preview_code,
        'invite_url': invite_url,
    })


@login_required
def join_meeting_view(request):
    if request.method == 'POST':
        form = JoinMeetingForm(request.POST)
        if form.is_valid():
            code = form.cleaned_data['meeting_code']
            meeting = Meeting.objects.filter(meeting_id=code).first()
            if not meeting:
                form.add_error('meeting_code', 'No meeting found with that ID.')
            elif not meeting.is_active:
                form.add_error('meeting_code', 'This meeting has already ended.')
            else:
                return redirect('meetings:room', meeting_id=meeting.meeting_id)
    else:
        form = JoinMeetingForm()

    return render(request, 'meetings/join_meeting.html', {'form': form})


@login_required
def meeting_room_view(request, meeting_id):
    meeting = get_object_or_404(Meeting, meeting_id=meeting_id)

    if not meeting.is_active:
        messages.error(request, 'This meeting has ended.')
        return redirect('meetings:dashboard')

    participant, created = Participant.objects.get_or_create(
        meeting=meeting,
        user=request.user,
    )
    if participant.is_removed and meeting.host != request.user:
        messages.error(request, 'You were removed from this meeting by the host.')
        return redirect('meetings:dashboard')

    if participant.left_at is not None:
        participant.left_at = None
        participant.save(update_fields=['left_at'])

    # Record a new history entry if user has no open history record for this meeting
    open_history = MeetingHistory.objects.filter(
        user=request.user,
        meeting=meeting,
        left_at__isnull=True,
    ).exists()
    if not open_history:
        MeetingHistory.objects.create(user=request.user, meeting=meeting)

    ice_servers = [{'urls': settings.STUN_SERVERS}]
    if settings.TURN_SERVER_URL:
        turn_entry = {'urls': settings.TURN_SERVER_URL}
        if settings.TURN_USERNAME:
            turn_entry['username'] = settings.TURN_USERNAME
        if settings.TURN_CREDENTIAL:
            turn_entry['credential'] = settings.TURN_CREDENTIAL
        ice_servers.append(turn_entry)

    recent_messages = (
        Message.objects.filter(meeting=meeting)
        .select_related('sender')
        .order_by('-timestamp')[:50]
    )
    recent_messages = list(reversed(recent_messages))

    shared_files = (
        SharedFile.objects.filter(meeting=meeting)
        .select_related('uploaded_by')
        .order_by('-uploaded_at')
    )

    invite_url = request.build_absolute_uri(
        reverse('meetings:room', kwargs={'meeting_id': meeting.meeting_id})
    )

    return render(request, 'meetings/room.html', {
        'meeting': meeting,
        'is_host': meeting.host_id == request.user.id,
        'invite_url': invite_url,
        'ice_servers_json': json.dumps(ice_servers),
        'recent_messages': recent_messages,
        'shared_files': shared_files,
        'max_upload_mb': settings.MAX_UPLOAD_SIZE // (1024 * 1024),
    })


@login_required
@require_POST
def leave_meeting_view(request, meeting_id):
    meeting = get_object_or_404(Meeting, meeting_id=meeting_id)
    now = timezone.now()
    Participant.objects.filter(meeting=meeting, user=request.user).update(left_at=now)
    MeetingHistory.objects.filter(
        meeting=meeting,
        user=request.user,
        left_at__isnull=True,
    ).update(left_at=now)
    messages.info(request, f'You left "{meeting.title}".')
    return redirect('meetings:dashboard')


@login_required
@require_POST
def end_meeting_view(request, meeting_id):
    meeting = get_object_or_404(Meeting, meeting_id=meeting_id)
    if meeting.host_id != request.user.id:
        messages.error(request, 'Only the host can end the meeting.')
        return redirect('meetings:room', meeting_id=meeting.meeting_id)

    now = timezone.now()
    meeting.is_active = False
    meeting.save(update_fields=['is_active'])
    Participant.objects.filter(meeting=meeting, left_at__isnull=True).update(left_at=now)
    MeetingHistory.objects.filter(meeting=meeting, left_at__isnull=True).update(left_at=now)

    channel_layer = get_channel_layer()
    async_to_sync(channel_layer.group_send)(
        f'meeting_{meeting.meeting_id}',
        {
            'type': 'meeting_ended',
            'ended_by': request.user.username,
        },
    )
    messages.success(request, f'Meeting "{meeting.title}" has been ended.')
    return redirect('meetings:dashboard')


@login_required
@require_POST
def remove_participant_view(request, meeting_id, user_id):
    meeting = get_object_or_404(Meeting, meeting_id=meeting_id)
    if meeting.host_id != request.user.id:
        return JsonResponse({'error': 'Only the host can remove participants.'}, status=403)
    if user_id == request.user.id:
        return JsonResponse({'error': 'Host cannot remove themselves.'}, status=400)

    now = timezone.now()
    updated = Participant.objects.filter(meeting=meeting, user_id=user_id).update(
        is_removed=True,
        left_at=now,
    )
    MeetingHistory.objects.filter(
        meeting=meeting,
        user_id=user_id,
        left_at__isnull=True,
    ).update(left_at=now)

    if not updated:
        return JsonResponse({'error': 'Participant not found.'}, status=404)

    channel_layer = get_channel_layer()
    async_to_sync(channel_layer.group_send)(
        f'meeting_{meeting.meeting_id}',
        {
            'type': 'participant_removed',
            'target_user_id': user_id,
        },
    )
    return JsonResponse({'status': 'removed', 'user_id': user_id})

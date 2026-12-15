import os
from asgiref.sync import async_to_sync
from channels.layers import get_channel_layer
from django.conf import settings
from django.contrib.auth.decorators import login_required
from django.http import FileResponse, Http404, JsonResponse
from django.shortcuts import get_object_or_404
from django.urls import reverse
from django.views.decorators.http import require_POST
from meetings.models import Meeting, Participant
from .models import SharedFile


def _is_authorized_participant(meeting, user):
    if meeting.host_id == user.id:
        return True
    return Participant.objects.filter(
        meeting=meeting,
        user=user,
        is_removed=False,
    ).exists()


@login_required
@require_POST
def upload_file_view(request, meeting_id):
    meeting = get_object_or_404(Meeting, meeting_id=meeting_id, is_active=True)
    if not _is_authorized_participant(meeting, request.user):
        return JsonResponse({'error': 'You are not authorized to upload files to this meeting.'}, status=403)

    uploaded = request.FILES.get('file')
    if not uploaded:
        return JsonResponse({'error': 'No file was provided.'}, status=400)

    if uploaded.size > settings.MAX_UPLOAD_SIZE:
        max_mb = settings.MAX_UPLOAD_SIZE // (1024 * 1024)
        return JsonResponse({'error': f'File exceeds the {max_mb} MB size limit.'}, status=400)

    safe_name = os.path.basename(uploaded.name)
    _, ext = os.path.splitext(safe_name.lower())
    if ext not in settings.ALLOWED_UPLOAD_EXTENSIONS:
        return JsonResponse({'error': f'File type "{ext or "unknown"}" is not permitted.'}, status=400)

    shared = SharedFile.objects.create(
        meeting=meeting,
        uploaded_by=request.user,
        file=uploaded,
        original_filename=safe_name,
        file_size=uploaded.size,
    )

    download_url = reverse('collaboration:download_file', kwargs={
        'meeting_id': meeting.meeting_id,
        'file_id': shared.id,
    })

    payload = {
        'id': shared.id,
        'filename': shared.original_filename,
        'size': shared.human_size,
        'uploaded_by': request.user.username,
        'uploaded_at': shared.uploaded_at.strftime('%H:%M'),
        'download_url': download_url,
    }

    channel_layer = get_channel_layer()
    async_to_sync(channel_layer.group_send)(
        f'meeting_{meeting.meeting_id}',
        {
            'type': 'file_shared',
            'file': payload,
        },
    )

    return JsonResponse({'status': 'ok', 'file': payload}, status=201)


@login_required
def download_file_view(request, meeting_id, file_id):
    meeting = get_object_or_404(Meeting, meeting_id=meeting_id)
    if not _is_authorized_participant(meeting, request.user):
        return JsonResponse({'error': 'You are not authorized to download this file.'}, status=403)

    shared = get_object_or_404(SharedFile, id=file_id, meeting=meeting)
    if not shared.file or not shared.file.storage.exists(shared.file.name):
        raise Http404('File not found on storage.')

    return FileResponse(
        shared.file.open('rb'),
        as_attachment=True,
        filename=shared.original_filename,
    )

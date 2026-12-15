from django.contrib import admin
from .models import Meeting, MeetingHistory, Participant


@admin.register(Meeting)
class MeetingAdmin(admin.ModelAdmin):
    list_display = ('meeting_id', 'title', 'host', 'is_private', 'is_active', 'created_at')
    list_filter = ('is_active', 'is_private')
    search_fields = ('meeting_id', 'title', 'host__username')


@admin.register(Participant)
class ParticipantAdmin(admin.ModelAdmin):
    list_display = ('meeting', 'user', 'joined_at', 'left_at', 'is_removed')


@admin.register(MeetingHistory)
class MeetingHistoryAdmin(admin.ModelAdmin):
    list_display = ('user', 'meeting', 'joined_at', 'left_at')

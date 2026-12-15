from django.contrib import admin
from .models import Message, SharedFile


@admin.register(Message)
class MessageAdmin(admin.ModelAdmin):
    list_display = ('meeting', 'sender', 'timestamp')
    search_fields = ('message', 'sender__username', 'meeting__meeting_id')


@admin.register(SharedFile)
class SharedFileAdmin(admin.ModelAdmin):
    list_display = ('original_filename', 'meeting', 'uploaded_by', 'file_size', 'uploaded_at')

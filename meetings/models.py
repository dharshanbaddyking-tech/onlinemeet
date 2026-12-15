import secrets
import string
from django.conf import settings
from django.db import models


def generate_meeting_code():
    """Generate a readable unique meeting ID like 'k9m-4x2p-q7n'."""
    alphabet = string.ascii_lowercase + string.digits
    part1 = ''.join(secrets.choice(alphabet) for _ in range(3))
    part2 = ''.join(secrets.choice(alphabet) for _ in range(4))
    part3 = ''.join(secrets.choice(alphabet) for _ in range(3))
    return f'{part1}-{part2}-{part3}'


class Meeting(models.Model):
    meeting_id = models.CharField(max_length=24, unique=True, db_index=True, default=generate_meeting_code)
    title = models.CharField(max_length=120)
    description = models.TextField(blank=True)
    host = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='hosted_meetings',
    )
    is_private = models.BooleanField(default=True)
    created_at = models.DateTimeField(auto_now_add=True)
    is_active = models.BooleanField(default=True)

    class Meta:
        ordering = ['-created_at']

    def __str__(self):
        return f'{self.title} ({self.meeting_id})'


class Participant(models.Model):
    meeting = models.ForeignKey(
        Meeting,
        on_delete=models.CASCADE,
        related_name='participants',
    )
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='meeting_participations',
    )
    joined_at = models.DateTimeField(auto_now_add=True)
    left_at = models.DateTimeField(null=True, blank=True)
    is_removed = models.BooleanField(default=False)

    class Meta:
        unique_together = ('meeting', 'user')
        ordering = ['joined_at']

    def __str__(self):
        return f'{self.user.username} in {self.meeting.meeting_id}'


class MeetingHistory(models.Model):
    user = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name='meeting_history',
    )
    meeting = models.ForeignKey(
        Meeting,
        on_delete=models.CASCADE,
        related_name='history_records',
    )
    joined_at = models.DateTimeField(auto_now_add=True)
    left_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ['-joined_at']
        verbose_name_plural = 'Meeting histories'

    def __str__(self):
        return f'{self.user.username} - {self.meeting.meeting_id}'

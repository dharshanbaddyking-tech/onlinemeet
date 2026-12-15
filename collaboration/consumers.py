import json
from channels.db import database_sync_to_async
from channels.generic.websocket import AsyncWebsocketConsumer
from django.utils import timezone
from meetings.models import Meeting, Participant
from .models import Message


class MeetingConsumer(AsyncWebsocketConsumer):
    async def connect(self):
        self.meeting_id = self.scope['url_route']['kwargs']['meeting_id']
        self.user = self.scope.get('user')

        if not self.user or not self.user.is_authenticated:
            await self.close(code=4001)
            return

        access = await self._check_meeting_access()
        if not access['allowed']:
            await self.close(code=4003)
            return

        self.is_host = access['is_host']
        self.room_group_name = f'meeting_{self.meeting_id}'
        self.user_group_name = f'user_{self.meeting_id}_{self.user.id}'

        await self.channel_layer.group_add(self.room_group_name, self.channel_name)
        await self.channel_layer.group_add(self.user_group_name, self.channel_name)
        await self.accept()

        await self.channel_layer.group_send(
            self.room_group_name,
            {
                'type': 'peer_joined',
                'user_id': self.user.id,
                'username': self.user.username,
                'display_name': self.user.display_name,
                'avatar_url': self._get_avatar_url(),
                'is_host': self.is_host,
            },
        )

    async def disconnect(self, close_code):
        if hasattr(self, 'room_group_name'):
            await self.channel_layer.group_send(
                self.room_group_name,
                {
                    'type': 'peer_left',
                    'user_id': self.user.id,
                    'username': self.user.username,
                },
            )
            await self.channel_layer.group_discard(self.room_group_name, self.channel_name)
        if hasattr(self, 'user_group_name'):
            await self.channel_layer.group_discard(self.user_group_name, self.channel_name)

    async def receive(self, text_data=None, bytes_data=None):
        if not text_data:
            return
        try:
            data = json.loads(text_data)
        except json.JSONDecodeError:
            return

        msg_type = data.get('type')

        if msg_type in ('offer', 'answer', 'ice_candidate'):
            target_id = data.get('target_user_id')
            if not target_id:
                return
            await self.channel_layer.group_send(
                f'user_{self.meeting_id}_{target_id}',
                {
                    'type': 'webrtc_signal',
                    'signal_type': msg_type,
                    'sender_id': self.user.id,
                    'sender_username': self.user.username,
                    'sender_display_name': self.user.display_name,
                    'sender_avatar': self._get_avatar_url(),
                    'is_host': self.is_host,
                    'payload': data.get('payload'),
                },
            )

        elif msg_type == 'peer_info':
            target_id = data.get('target_user_id')
            if not target_id:
                return
            await self.channel_layer.group_send(
                f'user_{self.meeting_id}_{target_id}',
                {
                    'type': 'peer_info_event',
                    'user_id': self.user.id,
                    'username': self.user.username,
                    'display_name': self.user.display_name,
                    'avatar_url': self._get_avatar_url(),
                    'is_host': self.is_host,
                    'mic_enabled': bool(data.get('mic_enabled', True)),
                    'cam_enabled': bool(data.get('cam_enabled', True)),
                    'screen_sharing': bool(data.get('screen_sharing', False)),
                },
            )

        elif msg_type == 'media_state':
            await self.channel_layer.group_send(
                self.room_group_name,
                {
                    'type': 'media_state_event',
                    'user_id': self.user.id,
                    'mic_enabled': bool(data.get('mic_enabled', True)),
                    'cam_enabled': bool(data.get('cam_enabled', True)),
                    'screen_sharing': bool(data.get('screen_sharing', False)),
                },
            )

        elif msg_type == 'chat_message':
            content = (data.get('message') or '').strip()
            if not content or len(content) > 2000:
                return
            saved = await self._save_chat_message(content)
            if saved:
                await self.channel_layer.group_send(
                    self.room_group_name,
                    {
                        'type': 'chat_message_event',
                        'id': saved['id'],
                        'sender_id': self.user.id,
                        'sender_username': self.user.username,
                        'sender_display_name': self.user.display_name,
                        'message': saved['message'],
                        'timestamp': saved['timestamp'],
                    },
                )

        elif msg_type in ('whiteboard_draw', 'whiteboard_text', 'whiteboard_clear'):
            await self.channel_layer.group_send(
                self.room_group_name,
                {
                    'type': 'whiteboard_event',
                    'action': msg_type,
                    'sender_id': self.user.id,
                    'payload': data.get('payload', {}),
                },
            )

    # Group event handlers
    async def peer_joined(self, event):
        await self.send(text_data=json.dumps({
            'type': 'peer_joined',
            'user_id': event['user_id'],
            'username': event['username'],
            'display_name': event['display_name'],
            'avatar_url': event['avatar_url'],
            'is_host': event['is_host'],
        }))

    async def peer_left(self, event):
        await self.send(text_data=json.dumps({
            'type': 'peer_left',
            'user_id': event['user_id'],
            'username': event['username'],
        }))

    async def peer_info_event(self, event):
        await self.send(text_data=json.dumps({
            'type': 'peer_info',
            'user_id': event['user_id'],
            'username': event['username'],
            'display_name': event['display_name'],
            'avatar_url': event['avatar_url'],
            'is_host': event['is_host'],
            'mic_enabled': event['mic_enabled'],
            'cam_enabled': event['cam_enabled'],
            'screen_sharing': event['screen_sharing'],
        }))

    async def webrtc_signal(self, event):
        await self.send(text_data=json.dumps({
            'type': event['signal_type'],
            'sender_id': event['sender_id'],
            'sender_username': event['sender_username'],
            'sender_display_name': event['sender_display_name'],
            'sender_avatar': event['sender_avatar'],
            'is_host': event['is_host'],
            'payload': event['payload'],
        }))

    async def media_state_event(self, event):
        await self.send(text_data=json.dumps({
            'type': 'media_state',
            'user_id': event['user_id'],
            'mic_enabled': event['mic_enabled'],
            'cam_enabled': event['cam_enabled'],
            'screen_sharing': event['screen_sharing'],
        }))

    async def chat_message_event(self, event):
        await self.send(text_data=json.dumps({
            'type': 'chat_message',
            'id': event['id'],
            'sender_id': event['sender_id'],
            'sender_username': event['sender_username'],
            'sender_display_name': event['sender_display_name'],
            'message': event['message'],
            'timestamp': event['timestamp'],
        }))

    async def whiteboard_event(self, event):
        await self.send(text_data=json.dumps({
            'type': event['action'],
            'sender_id': event['sender_id'],
            'payload': event['payload'],
        }))

    async def file_shared(self, event):
        await self.send(text_data=json.dumps({
            'type': 'file_shared',
            'file': event['file'],
        }))

    async def participant_removed(self, event):
        await self.send(text_data=json.dumps({
            'type': 'participant_removed',
            'target_user_id': event['target_user_id'],
        }))

    async def meeting_ended(self, event):
        await self.send(text_data=json.dumps({
            'type': 'meeting_ended',
            'ended_by': event['ended_by'],
        }))

    def _get_avatar_url(self):
        if self.user.profile_picture:
            try:
                return self.user.profile_picture.url
            except ValueError:
                return ''
        return ''

    @database_sync_to_async
    def _check_meeting_access(self):
        meeting = Meeting.objects.filter(meeting_id=self.meeting_id, is_active=True).first()
        if not meeting:
            return {'allowed': False, 'is_host': False}

        is_host = meeting.host_id == self.user.id
        if is_host:
            return {'allowed': True, 'is_host': True}

        participant = Participant.objects.filter(meeting=meeting, user=self.user).first()
        if participant and participant.is_removed:
            return {'allowed': False, 'is_host': False}

        return {'allowed': True, 'is_host': False}

    @database_sync_to_async
    def _save_chat_message(self, content):
        meeting = Meeting.objects.filter(meeting_id=self.meeting_id, is_active=True).first()
        if not meeting:
            return None
        msg = Message.objects.create(
            meeting=meeting,
            sender=self.user,
            message=content,
        )
        return {
            'id': msg.id,
            'message': msg.message,
            'timestamp': timezone.localtime(msg.timestamp).strftime('%H:%M'),
        }

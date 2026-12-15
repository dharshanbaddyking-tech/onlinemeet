import shutil
import tempfile
from channels.testing import WebsocketCommunicator
from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings, TestCase, TransactionTestCase
from django.urls import reverse
from config.asgi import application
from meetings.models import Meeting, Participant
from .models import Message, SharedFile

User = get_user_model()


class FileSharingSecurityTests(TestCase):
    def setUp(self):
        self.temp_media = tempfile.mkdtemp()
        self.host = User.objects.create_user(username='host1', email='h@example.com', password='Password123!')
        self.guest = User.objects.create_user(username='guest1', email='g@example.com', password='Password123!')
        self.outsider = User.objects.create_user(username='out1', email='o@example.com', password='Password123!')
        self.meeting = Meeting.objects.create(meeting_id='sec-1111-aaa', title='Sec Room', host=self.host)
        Participant.objects.create(meeting=self.meeting, user=self.guest)

    def tearDown(self):
        shutil.rmtree(self.temp_media, ignore_errors=True)

    def test_upload_and_authorized_download(self):
        with override_settings(MEDIA_ROOT=self.temp_media):
            self.client.force_login(self.guest)
            valid_file = SimpleUploadedFile('notes.txt', b'hello meeting', content_type='text/plain')
            res = self.client.post(
                reverse('collaboration:upload_file', kwargs={'meeting_id': self.meeting.meeting_id}),
                {'file': valid_file},
            )
            self.assertEqual(res.status_code, 201)
            shared = SharedFile.objects.get(meeting=self.meeting)

            # Disallowed extension
            bad_file = SimpleUploadedFile('malware.exe', b'MZ...', content_type='application/octet-stream')
            res_bad = self.client.post(
                reverse('collaboration:upload_file', kwargs={'meeting_id': self.meeting.meeting_id}),
                {'file': bad_file},
            )
            self.assertEqual(res_bad.status_code, 400)

            # Authorized guest can download
            dl_url = reverse('collaboration:download_file', kwargs={
                'meeting_id': self.meeting.meeting_id,
                'file_id': shared.id,
            })
            res_dl = self.client.get(dl_url)
            self.assertEqual(res_dl.status_code, 200)

            # Outsider is blocked
            self.client.force_login(self.outsider)
            res_out = self.client.get(dl_url)
            self.assertEqual(res_out.status_code, 403)


class WebSocketConsumerTests(TransactionTestCase):
    async def test_chat_and_whiteboard_sync(self):
        user = await User.objects.acreate_user(username='wsuser', email='ws@example.com', password='Password123!')
        meeting = await Meeting.objects.acreate(meeting_id='ws-2222-bbb', title='WS Room', host=user)

        await self.async_client.aforce_login(user)
        session_cookie = self.async_client.cookies.get('sessionid').value

        communicator = WebsocketCommunicator(
            application,
            f'/ws/meeting/{meeting.meeting_id}/',
            headers=[
                (b'origin', b'http://localhost:8000'),
                (b'host', b'localhost:8000'),
                (b'cookie', f'sessionid={session_cookie}'.encode()),
            ],
        )
        connected, _ = await communicator.connect()
        self.assertTrue(connected)

        # Should receive own peer_joined
        join_evt = await communicator.receive_json_from()
        self.assertEqual(join_evt['type'], 'peer_joined')
        self.assertEqual(join_evt['username'], 'wsuser')

        # Send chat message
        await communicator.send_json_to({'type': 'chat_message', 'message': 'Hello WebSocket!'})
        chat_evt = await communicator.receive_json_from()
        self.assertEqual(chat_evt['type'], 'chat_message')
        self.assertEqual(chat_evt['message'], 'Hello WebSocket!')
        self.assertEqual(await Message.objects.filter(meeting=meeting).acount(), 1)

        # Send whiteboard draw event
        await communicator.send_json_to({
            'type': 'whiteboard_draw',
            'payload': {'x0': 0.1, 'y0': 0.1, 'x1': 0.2, 'y1': 0.2, 'color': '#000', 'size': 4, 'tool': 'pen'},
        })
        wb_evt = await communicator.receive_json_from()
        self.assertEqual(wb_evt['type'], 'whiteboard_draw')

        await communicator.disconnect()

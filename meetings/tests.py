from django.contrib.auth import get_user_model
from django.test import TestCase
from django.urls import reverse
from .models import Meeting, MeetingHistory, Participant

User = get_user_model()


class AuthAndMeetingFlowTests(TestCase):
    def setUp(self):
        self.user1 = User.objects.create_user(
            username='alice',
            email='alice@example.com',
            password='StrongPassword123!',
        )
        self.user2 = User.objects.create_user(
            username='bob',
            email='bob@example.com',
            password='StrongPassword123!',
        )

    def test_landing_page_loads(self):
        res = self.client.get(reverse('meetings:landing'))
        self.assertEqual(res.status_code, 200)
        self.assertContains(res, 'NexMeet')

    def test_registration_and_login(self):
        res = self.client.post(reverse('accounts:register'), {
            'username': 'charlie',
            'email': 'charlie@example.com',
            'password1': 'StrongPassword123!',
            'password2': 'StrongPassword123!',
        })
        self.assertRedirects(res, reverse('meetings:dashboard'))
        self.assertTrue(User.objects.filter(username='charlie').exists())

        self.client.post(reverse('accounts:logout'))
        res_login = self.client.post(reverse('accounts:login'), {
            'identifier': 'charlie@example.com',
            'password': 'StrongPassword123!',
        })
        self.assertRedirects(res_login, reverse('meetings:dashboard'))

    def test_dashboard_requires_login(self):
        res = self.client.get(reverse('meetings:dashboard'))
        self.assertEqual(res.status_code, 302)
        self.assertIn('/accounts/login/', res.url)

    def test_create_join_leave_and_remove_participant(self):
        self.client.force_login(self.user1)
        res = self.client.post(reverse('meetings:create'), {
            'meeting_id': 'tst-1234-xyz',
            'title': 'Architecture Review',
            'description': 'Q4 planning',
            'is_private': True,
        })
        self.assertRedirects(res, reverse('meetings:room', kwargs={'meeting_id': 'tst-1234-xyz'}))
        meeting = Meeting.objects.get(meeting_id='tst-1234-xyz')

        # User 2 joins
        self.client.force_login(self.user2)
        res_join = self.client.post(reverse('meetings:join'), {
            'meeting_code': 'tst-1234-xyz',
        })
        self.assertRedirects(res_join, reverse('meetings:room', kwargs={'meeting_id': 'tst-1234-xyz'}))
        res_room = self.client.get(reverse('meetings:room', kwargs={'meeting_id': 'tst-1234-xyz'}))
        self.assertEqual(res_room.status_code, 200)
        self.assertTrue(Participant.objects.filter(meeting=meeting, user=self.user2).exists())
        self.assertTrue(MeetingHistory.objects.filter(meeting=meeting, user=self.user2).exists())

        # Host removes user 2
        self.client.force_login(self.user1)
        res_kick = self.client.post(
            reverse('meetings:remove_participant', kwargs={
                'meeting_id': 'tst-1234-xyz',
                'user_id': self.user2.id,
            })
        )
        self.assertEqual(res_kick.status_code, 200)

        # User 2 can no longer enter room
        self.client.force_login(self.user2)
        res_rejoin = self.client.get(reverse('meetings:room', kwargs={'meeting_id': 'tst-1234-xyz'}))
        self.assertRedirects(res_rejoin, reverse('meetings:dashboard'))

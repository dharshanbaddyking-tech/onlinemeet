from django.urls import path
from . import views

app_name = 'meetings'

urlpatterns = [
    path('', views.landing_view, name='landing'),
    path('dashboard/', views.dashboard_view, name='dashboard'),
    path('meetings/create/', views.create_meeting_view, name='create'),
    path('meetings/join/', views.join_meeting_view, name='join'),
    path('room/<str:meeting_id>/', views.meeting_room_view, name='room'),
    path('room/<str:meeting_id>/leave/', views.leave_meeting_view, name='leave'),
    path('room/<str:meeting_id>/end/', views.end_meeting_view, name='end'),
    path('room/<str:meeting_id>/remove/<int:user_id>/', views.remove_participant_view, name='remove_participant'),
]

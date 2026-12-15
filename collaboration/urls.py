from django.urls import path
from . import views

app_name = 'collaboration'

urlpatterns = [
    path('room/<str:meeting_id>/upload/', views.upload_file_view, name='upload_file'),
    path('room/<str:meeting_id>/download/<int:file_id>/', views.download_file_view, name='download_file'),
]

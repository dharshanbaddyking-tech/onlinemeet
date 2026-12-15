from django.contrib import admin
from django.contrib.auth.admin import UserAdmin
from .models import User


@admin.register(User)
class CustomUserAdmin(UserAdmin):
    list_display = ('username', 'email', 'is_staff', 'created_at')
    fieldsets = UserAdmin.fieldsets + (
        ('Profile', {'fields': ('profile_picture',)}),
    )

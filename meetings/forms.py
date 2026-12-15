from django import forms
from .models import Meeting


class CreateMeetingForm(forms.ModelForm):
    class Meta:
        model = Meeting
        fields = ('title', 'description', 'is_private')
        widgets = {
            'title': forms.TextInput(attrs={
                'class': 'form-input',
                'placeholder': 'e.g., Weekly Product Sync',
                'maxlength': '120',
            }),
            'description': forms.Textarea(attrs={
                'class': 'form-input',
                'placeholder': 'Optional agenda or notes for participants...',
                'rows': 3,
            }),
            'is_private': forms.CheckboxInput(attrs={
                'class': 'form-checkbox',
            }),
        }


class JoinMeetingForm(forms.Form):
    meeting_code = forms.CharField(
        label='Meeting ID or Invite Link',
        max_length=255,
        widget=forms.TextInput(attrs={
            'class': 'form-input',
            'placeholder': 'Enter meeting ID (e.g., k9m-4x2p-q7n) or paste invite URL',
        }),
    )

    def clean_meeting_code(self):
        raw = self.cleaned_data['meeting_code'].strip()
        if '/room/' in raw:
            raw = raw.rstrip('/').split('/room/')[-1].split('?')[0]
        return raw.lower()

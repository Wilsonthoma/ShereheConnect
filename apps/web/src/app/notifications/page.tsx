'use client';

import { ProtectedRoute } from '@/components/auth';
import { AttendeePageShell } from '@/components/layout/AttendeePageShell';
import { NotificationsContent } from '@/components/notifications/NotificationsContent';

export default function NotificationsPage() {
  return (
    <ProtectedRoute>
      <AttendeePageShell>
        <NotificationsContent />
      </AttendeePageShell>
    </ProtectedRoute>
  );
}
'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { isLoggedIn } from '@/lib/auth';
import { FullPageLoader } from '@/components/ui/Loader';

export interface ProtectedRouteProps {
  children: ReactNode;
  redirectTo?: string;
}

export function ProtectedRoute({
  children,
  redirectTo = '/login',
}: ProtectedRouteProps) {
  const router = useRouter();
  const pathname = usePathname();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!isLoggedIn()) {
      const target = pathname || '/';
      router.replace(`${redirectTo}?next=${encodeURIComponent(target)}`);
    } else {
      setReady(true);
    }
  }, [router, pathname, redirectTo]);

  if (!ready) {
    return <FullPageLoader message="Loading..." />;
  }

  return <>{children}</>;
}

export default ProtectedRoute;
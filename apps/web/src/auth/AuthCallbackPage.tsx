import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { useAuth } from './AuthContext';

/** /auth/callback — finishes the OIDC code+PKCE exchange, then goes home. */
export function AuthCallbackPage() {
  const { completeLogin } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const ran = useRef(false);

  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    completeLogin()
      .then(() => navigate('/', { replace: true }))
      .catch((err: unknown) =>
        setError(err instanceof Error ? err.message : 'Sign-in callback failed'),
      );
  }, [completeLogin, navigate]);

  return (
    <div className="flex h-full items-center justify-center bg-canvas">
      <p className="text-sm text-muted">{error ?? 'Completing sign-in…'}</p>
    </div>
  );
}

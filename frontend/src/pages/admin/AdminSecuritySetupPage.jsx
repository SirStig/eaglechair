import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { m } from 'framer-motion';
import Button from '../../components/ui/Button';
import Input from '../../components/ui/Input';
import Card from '../../components/ui/Card';
import { useAuthStore } from '../../store/authStore';
import {
  getSetupStatus,
  getPasskeyRegisterOptions,
  registerPasskey,
  getMfaSetupOptions,
  enableMfa,
} from '../../services/adminAuthService';
import { createPasskey, isPasskeySupported } from '../../utils/passkey';
import { useToast } from '../../contexts/ToastContext';
import { apiErrorText, fieldErrorsFromApi, focusFirstInvalid, invalidInputClass } from '../../components/admin/formFeedback';

// The provisioning URI contains the TOTP secret, so the QR code is drawn in
// the browser; it must never be sent to a third-party QR service.
const TotpQrCode = ({ uri }) => {
  const [dataUrl, setDataUrl] = useState(null);
  useEffect(() => {
    let cancelled = false;
    import('qrcode')
      .then(({ toDataURL }) => toDataURL(uri, { width: 200, margin: 1, errorCorrectionLevel: 'M' }))
      .then((url) => { if (!cancelled) setDataUrl(url); })
      .catch(() => { if (!cancelled) setDataUrl(null); });
    return () => { cancelled = true; };
  }, [uri]);
  if (!dataUrl) return <div className="w-[200px] h-[200px] rounded bg-dark-700 animate-pulse" />;
  return <img src={dataUrl} alt="QR Code" width={200} height={200} className="rounded" />;
};

const AdminSecuritySetupPage = () => {
  const navigate = useNavigate();
  const toast = useToast();
  const formRef = useRef(null);
  const { user, isAuthenticated } = useAuthStore();
  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [mfaSecret, setMfaSecret] = useState(null);
  const [mfaCode, setMfaCode] = useState('');
  const [codeError, setCodeError] = useState('');
  const [error, setError] = useState(null);
  const [passkeyDone, setPasskeyDone] = useState(false);
  const [mfaDone, setMfaDone] = useState(false);

  useEffect(() => {
    if (!isAuthenticated || user?.type !== 'admin') {
      navigate('/login', { state: { from: { pathname: '/admin/setup-security' } } });
      return;
    }
    getSetupStatus()
      .then(setStatus)
      .catch((err) => {
        if (err?.status === 401 || err?.response?.status === 401) {
          navigate('/login', { replace: true, state: { from: { pathname: '/admin/setup-security' } } });
          return;
        }
        setError('Failed to load setup status');
      })
      .finally(() => setLoading(false));
  }, [isAuthenticated, user, navigate]);

  useEffect(() => {
    if (status?.needsPasskey === false) setPasskeyDone(true);
    if (status?.needsMfa === false) setMfaDone(true);
  }, [status]);

  const handlePasskeyRegister = async () => {
    setError(null);
    try {
      // The server keeps the challenge; we only echo back its id
      const { challengeId, ...publicKeyOptions } = await getPasskeyRegisterOptions();
      const credential = await createPasskey(publicKeyOptions);
      if (!credential) {
        setError('Passkey registration was cancelled');
        return;
      }
      await registerPasskey({ challengeId, credential });
      setPasskeyDone(true);
      if (!status?.needsMfa) navigate('/admin/dashboard', { replace: true });
    } catch (err) {
      setError(err.response?.data?.detail || err.message || 'Passkey registration failed');
    }
  };

  const handleMfaStart = async () => {
    setError(null);
    try {
      const data = await getMfaSetupOptions();
      if (data.enabled) {
        setMfaDone(true);
        if (!status?.needsPasskey) navigate('/admin/dashboard', { replace: true });
        return;
      }
      setMfaSecret(data);
    } catch (err) {
      setError(err.response?.data?.detail || err.message || 'Failed to get MFA options');
    }
  };

  const handleMfaVerify = async (e) => {
    e?.preventDefault();
    if (!mfaCode || mfaCode.length < 6) {
      setError(null);
      setCodeError('Enter the 6-digit code from your authenticator app');
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
      return;
    }
    setError(null);
    setCodeError('');
    try {
      await enableMfa(mfaCode);
      setMfaDone(true);
      setMfaCode('');
      if (!status?.needsPasskey || passkeyDone) navigate('/admin/dashboard', { replace: true });
    } catch (err) {
      const text = apiErrorText(err, 'Invalid code');
      const mapped = fieldErrorsFromApi(err, ['code']);
      setCodeError(mapped.code || text);
      toast.error(text);
      requestAnimationFrame(() => focusFirstInvalid(formRef.current));
    }
  };

  const handleSkip = () => {
    navigate('/admin/dashboard', { replace: true });
  };

  if (!loading && !status) {
    return (
      <div className="min-h-screen bg-dark-900 flex items-center justify-center px-4">
        <div className="text-center">
          <p className="text-red-400 mb-4">{error || 'Failed to load setup status'}</p>
          <button
            type="button"
            onClick={() => navigate('/login', { replace: true })}
            className="text-primary-400 hover:underline"
          >
            Back to sign in
          </button>
        </div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-dark-900 flex items-center justify-center">
        <div className="animate-pulse text-dark-300">Loading...</div>
      </div>
    );
  }

  if (!status.requiresSetup) {
    navigate('/admin/dashboard', { replace: true });
    return null;
  }

  const showPasskey = status.needsPasskey;
  const showMfa = status.needsMfa;

  return (
    <div className="min-h-screen bg-gradient-to-br from-dark-900 via-dark-800 to-dark-900 flex items-center justify-center py-12 px-4">
      <m.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="w-full max-w-md"
      >
        <h2 className="text-2xl font-bold text-dark-50 mb-2 text-center">Security Setup Required</h2>
        <p className="text-dark-200 text-center mb-8">
          Set up both passkey and two-factor authentication for stronger security and longer sessions.
        </p>

        <Card className="bg-dark-800 border-dark-700 space-y-6">
          {error && (
            <div className="bg-red-900/30 border border-red-600 text-red-300 px-4 py-3 rounded-lg">
              {error}
            </div>
          )}

          {showPasskey && (
            <div>
              <h3 className="text-lg font-semibold text-dark-50 mb-2">
                {passkeyDone ? '✓ Passkey' : '1. Add Passkey'}
              </h3>
              {passkeyDone ? (
                <p className="text-dark-200">Passkey is set up.</p>
              ) : isPasskeySupported() ? (
                <Button onClick={handlePasskeyRegister} variant="primary" className="w-full">
                  Register Passkey
                </Button>
              ) : (
                <p className="text-dark-300 text-sm">Passkeys are not supported in this browser. Set up MFA instead.</p>
              )}
            </div>
          )}

          {showMfa && (
            <div>
              <h3 className="text-lg font-semibold text-dark-50 mb-2">
                {mfaDone ? '✓ Two-Factor Authentication' : '2. Two-Factor Authentication'}
              </h3>
              {mfaDone ? (
                <p className="text-dark-200">2FA is enabled.</p>
              ) : mfaSecret ? (
                <form ref={formRef} onSubmit={handleMfaVerify} className="space-y-4">
                  <p className="text-dark-200 text-sm">
                    Scan the QR code with your authenticator app (Google Authenticator, Authy, etc.), then enter the 6-digit code.
                  </p>
                  {mfaSecret.provisioningUri && (
                    <div className="flex justify-center py-4">
                      <TotpQrCode uri={mfaSecret.provisioningUri} />
                    </div>
                  )}
                  <Input
                    id="code"
                    label="Verification code"
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="000000"
                    value={mfaCode}
                    error={codeError}
                    className={invalidInputClass(!!codeError)}
                    onChange={(e) => {
                      setMfaCode(e.target.value.replace(/\D/g, ''));
                      if (codeError) setCodeError('');
                    }}
                  />
                  <Button type="submit" variant="primary" className="w-full">
                    Verify and Enable
                  </Button>
                </form>
              ) : (
                <Button onClick={handleMfaStart} variant="primary" className="w-full">
                  Set Up Authenticator App
                </Button>
              )}
            </div>
          )}

          {(showPasskey || showMfa) && (
            <Button onClick={handleSkip} variant="secondary" className="w-full mt-4">
              Skip for now
            </Button>
          )}
        </Card>
      </m.div>
    </div>
  );
};

export default AdminSecuritySetupPage;

import { Link } from 'react-router-dom';
import { Pencil } from 'lucide-react';
import { useAdminAuth } from '../../../contexts/AdminAuthContext';

const TONES = {
  light: 'text-primary-700 hover:text-primary-900',
  dark: 'text-primary-400 hover:text-primary-300',
};

/**
 * Same-tab link back to the admin editor for the record on screen.
 * Hidden from company users, logged-out visitors, and while the session
 * is still being checked.
 */
export default function AdminEditLink({ to, label, tone = 'light', className = '' }) {
  const { isAdmin } = useAdminAuth();
  if (!isAdmin() || !to || !label) return null;
  return (
    <Link
      to={to}
      className={`inline-flex items-center gap-1.5 text-sm font-medium underline-offset-2 hover:underline ${TONES[tone] || TONES.light} ${className}`}
    >
      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
      {label}
    </Link>
  );
}

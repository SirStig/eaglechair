import { ExternalLink } from 'lucide-react';

/**
 * Header action that opens the live page for the record being edited.
 * Same treatment as the other quiet header links (History, Edit product).
 */
export default function ViewOnSiteLink({ href, label, className = '' }) {
  if (!href || !label) return null;
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg px-3 text-sm text-dark-100 transition-colors hover:bg-dark-700 hover:text-dark-50 ${className}`}
      title={`${label} on the live site`}
    >
      <ExternalLink className="h-4 w-4" aria-hidden="true" />
      {label}
    </a>
  );
}

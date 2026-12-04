import { ExternalLink } from 'lucide-react';

export default function LinkedInProfileLink({
  href,
  className = '',
}: {
  href?: string | null;
  className?: string;
}) {
  if (!href) return null;

  let url: URL;
  try {
    url = new URL(href);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port ||
    !/^(?:[a-z0-9-]+\.)?linkedin\.com$/.test(url.hostname) ||
    !/^\/in\/[^/]+\/?$/.test(url.pathname)) return null;

  return (
    <a
      href={`${url.origin}${url.pathname}`}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(event) => event.stopPropagation()}
      className={`inline-flex items-center gap-1.5 rounded-sm text-xs font-semibold text-indigo-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-indigo-500 ${className}`}
    >
      Abrir LinkedIn
      <ExternalLink size={13} strokeWidth={1.75} aria-hidden="true" />
    </a>
  );
}

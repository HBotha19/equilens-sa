import React from 'react';

interface AvatarProps {
  name: string;
  url?: string | null; // a public profile photo (data:image/...), else the first-name initial
  size?: number; // px
  className?: string;
}

/** A person's public profile photo, or the initial of their first name on a blue circle */
export const Avatar: React.FC<AvatarProps> = ({ name, url, size = 32, className = '' }) => {
  const initial = name.trim().charAt(0).toUpperCase() || '?';
  const style = { width: size, height: size, fontSize: Math.round(size * 0.42) };
  if (url && url.startsWith('data:image/')) {
    return <img src={url} alt="" style={style} className={`rounded-full object-cover shrink-0 ${className}`} />;
  }
  return (
    <span
      aria-hidden="true"
      style={style}
      className={`rounded-full bg-linear-to-br from-[#5AC8FA] to-[#007AFF] text-white font-semibold flex items-center justify-center shrink-0 ${className}`}
    >
      {initial}
    </span>
  );
};

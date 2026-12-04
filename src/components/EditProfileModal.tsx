import React, { useRef, useState } from 'react';
import { Camera, Eye, EyeOff } from 'lucide-react';
import { Avatar } from './Avatar';
import { AvatarCropper } from './AvatarCropper';
import { Sheet } from './Sheet';
import { MIN_PASSWORD_LENGTH } from '../utils/accounts';
import { HANDLE_RE, ProfilePatch, normalizeHandle, updatePassword, updateProfile } from '../utils/cloudAccount';

interface EditProfileModalProps {
  userId: string;
  name: string;
  handle: string;
  avatarUrl: string | null;
  onSaved: (patch: { displayName: string; handle: string; avatarUrl: string | null }) => void;
  onClose: () => void;
}

const fieldClass =
  'w-full bg-[#767680]/10 rounded-xl px-3.5 py-2.5 text-[15px] text-black placeholder-[#8E8E93] outline-none focus:ring-2 focus:ring-[#007AFF]/40';

/** Public profile (photo, name, handle), shown on every post, and a password change */
export const EditProfileModal: React.FC<EditProfileModalProps> = ({ userId, name, handle, avatarUrl, onSaved, onClose }) => {
  const fileRef = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<string | null>(avatarUrl);
  const [displayName, setDisplayName] = useState(name);
  const [handleText, setHandleText] = useState(handle.replace(/^@/, ''));
  const [cropFile, setCropFile] = useState<File | null>(null);
  const photoBusy = cropFile !== null;
  const [saving, setSaving] = useState(false);
  const [profileMessage, setProfileMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordMessage, setPasswordMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const nextHandle = normalizeHandle(handleText);
  const handleValid = HANDLE_RE.test(nextHandle);
  const changed = displayName.trim() !== name || nextHandle !== handle || photo !== avatarUrl;

  // A picked photo opens Move and Scale; only the square chosen there becomes the profile photo
  const pickPhoto = (file: File | undefined) => {
    if (!file) return;
    setProfileMessage(null);
    if (file.type && !file.type.startsWith('image/')) {
      setProfileMessage({ ok: false, text: 'Choose a photo (JPEG, PNG, HEIC or WebP).' });
      return;
    }
    setCropFile(file);
  };

  const saveProfile = async () => {
    if (!changed || saving) return;
    setSaving(true);
    setProfileMessage(null);
    const patch: ProfilePatch = {};
    if (displayName.trim() !== name) patch.displayName = displayName;
    if (nextHandle !== handle) patch.handle = nextHandle;
    if (photo !== avatarUrl) patch.avatarUrl = photo;
    const result = await updateProfile(userId, patch);
    setSaving(false);
    if (!result.ok) {
      setProfileMessage({ ok: false, text: result.error });
      return;
    }
    onSaved({ displayName: displayName.trim(), handle: nextHandle, avatarUrl: photo });
    setProfileMessage({ ok: true, text: 'Saved.' });
  };

  const savePassword = async () => {
    setPasswordMessage(null);
    if (password.length < MIN_PASSWORD_LENGTH) {
      setPasswordMessage({ ok: false, text: `Use at least ${MIN_PASSWORD_LENGTH} characters.` });
      return;
    }
    if (password !== confirm) {
      setPasswordMessage({ ok: false, text: "The two passwords don't match." });
      return;
    }
    setPasswordBusy(true);
    const result = await updatePassword(password);
    setPasswordBusy(false);
    if (!result.ok) {
      setPasswordMessage({ ok: false, text: result.error });
      return;
    }
    setPassword('');
    setConfirm('');
    setPasswordMessage({ ok: true, text: 'Password changed. Use it next time you sign in.' });
  };

  return (
    <>
    <Sheet title="Edit Profile" ariaLabel="Edit profile" onClose={onClose} closeOnEscape={!cropFile} tall>
        <div className="p-4 space-y-5">
          {/* Public profile */}
          <section className="space-y-2">
            <h3 className="px-4 text-[11px] font-semibold uppercase tracking-wide text-[#8E8E93]">Public profile</h3>
            <div className="ios-card p-4 space-y-4">
              <div className="flex items-center gap-4">
                <Avatar name={displayName || name} url={photo} size={72} />
                <div className="flex flex-col items-start gap-1.5">
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      pickPhoto(e.target.files?.[0]);
                      e.target.value = ''; // picking the same photo again still opens the cropper
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    disabled={photoBusy}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#007AFF]/10 text-[#007AFF] text-[13px] font-semibold cursor-pointer disabled:opacity-50"
                  >
                    <Camera className="w-3.5 h-3.5" /> {photo ? 'Change Photo' : 'Add Photo'}
                  </button>
                  {photo && (
                    <button type="button" onClick={() => setPhoto(null)} className="text-[13px] font-semibold text-[#FF3B30] cursor-pointer">
                      Remove Photo
                    </button>
                  )}
                </div>
              </div>
              <p className="text-[11px] text-[#8E8E93]">
                Your photo, name and handle show on your profile and on the % card you choose to share. After picking a photo you can move and zoom it to fit the circle.
              </p>

              <label className="block space-y-1">
                <span className="text-[12px] font-semibold text-black">Name</span>
                <input value={displayName} maxLength={60} onChange={(e) => setDisplayName(e.target.value)} placeholder="Thando" className={fieldClass} />
              </label>
              <label className="block space-y-1">
                <span className="text-[12px] font-semibold text-black">Handle</span>
                <span className={`flex items-center bg-[#767680]/10 rounded-xl px-3.5 focus-within:ring-2 focus-within:ring-[#007AFF]/40 ${handleValid ? '' : 'ring-2 ring-[#FF3B30]/40'}`}>
                  <span className="text-[15px] text-[#8E8E93]">@</span>
                  <input
                    value={handleText}
                    maxLength={31}
                    onChange={(e) => setHandleText(e.target.value.replace(/^@+/, '').toLowerCase())}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    placeholder="thando"
                    className="w-full bg-transparent py-2.5 text-[15px] text-black placeholder-[#8E8E93] outline-none"
                  />
                </span>
                {!handleValid && <span className="block text-[11px] text-[#D70015]">2 to 30 lowercase letters, numbers or underscores.</span>}
              </label>

              {profileMessage && (
                <p className={`text-[12px] ${profileMessage.ok ? 'text-[#248A3D]' : 'text-[#D70015]'}`} role="status">
                  {profileMessage.text}
                </p>
              )}
              <button
                type="button"
                onClick={() => void saveProfile()}
                disabled={!changed || !handleValid || !displayName.trim() || saving || photoBusy}
                className="w-full py-2.5 rounded-full bg-[#007AFF] text-white text-[15px] font-semibold cursor-pointer disabled:opacity-40"
              >
                {saving ? 'Saving…' : 'Save Profile'}
              </button>
            </div>
          </section>

          {/* Password */}
          <section className="space-y-2">
            <h3 className="px-4 text-[11px] font-semibold uppercase tracking-wide text-[#8E8E93]">Change password</h3>
            <div className="ios-card p-4 space-y-2.5">
              <div className="flex items-center bg-[#767680]/10 rounded-xl pr-2 focus-within:ring-2 focus-within:ring-[#007AFF]/40">
                <input
                  type={showPassword ? 'text' : 'password'}
                  aria-label="New password"
                  placeholder={`New password (${MIN_PASSWORD_LENGTH}+ characters)`}
                  autoComplete="new-password"
                  autoCapitalize="none"
                  autoCorrect="off"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="flex-1 min-w-0 bg-transparent px-3.5 py-2.5 text-[15px] text-black placeholder-[#8E8E93] outline-none"
                />
                <button type="button" onClick={() => setShowPassword(!showPassword)} aria-label={showPassword ? 'Hide passwords' : 'Show passwords'} className="p-1.5 text-[#8E8E93] cursor-pointer">
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              <input
                type={showPassword ? 'text' : 'password'}
                aria-label="Confirm password"
                placeholder="Confirm new password"
                autoComplete="new-password"
                autoCapitalize="none"
                autoCorrect="off"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                className={fieldClass}
              />
              {passwordMessage && (
                <p className={`text-[12px] ${passwordMessage.ok ? 'text-[#248A3D]' : 'text-[#D70015]'}`} role="status">
                  {passwordMessage.text}
                </p>
              )}
              <button
                type="button"
                onClick={() => void savePassword()}
                disabled={!password || !confirm || passwordBusy}
                className="w-full py-2.5 rounded-full bg-[#007AFF]/10 text-[#007AFF] text-[15px] font-semibold cursor-pointer disabled:opacity-40"
              >
                {passwordBusy ? 'Changing…' : 'Change Password'}
              </button>
            </div>
          </section>
        </div>
    </Sheet>

      {/* Outside the sheet, so a tap in the cropper never reaches the sheet's backdrop */}
      {cropFile && (
        <AvatarCropper
          file={cropFile}
          onCancel={() => setCropFile(null)}
          onConfirm={(dataUrl) => {
            setPhoto(dataUrl);
            setCropFile(null);
          }}
        />
      )}
    </>
  );
};

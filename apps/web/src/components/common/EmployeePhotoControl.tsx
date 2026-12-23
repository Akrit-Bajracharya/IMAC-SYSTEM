import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Camera, Trash2 } from 'lucide-react';
import { Avatar } from './Avatar.js';
import { Button } from '../ui/button.js';
import { resizePhotoForUpload } from '../../lib/imageResize.js';
import { deleteEmployeePhoto, uploadEmployeePhoto } from '../../api/directory.js';

interface EmployeePhotoControlProps {
  targetId: string;
  name: string;
  photoUrl?: string | null;
  variant?: 'default' | 'onPrimary';
  onUpdated?: (nextPhotoUrl: string | null) => void;
}

export function EmployeePhotoControl({
  targetId,
  name,
  photoUrl,
  variant = 'default',
  onUpdated,
}: EmployeePhotoControlProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [localPhotoUrl, setLocalPhotoUrl] = useState<string | null | undefined>(undefined);

  const effectivePhotoUrl = localPhotoUrl !== undefined ? localPhotoUrl : (photoUrl ?? null);

  const invalidatePhotoCaches = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['auth', 'me'] }),
      queryClient.invalidateQueries({ queryKey: ['employees'] }),
      queryClient.invalidateQueries({ queryKey: ['admin', 'users'] }),
    ]);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setErrorMsg(null);
    setBusy(true);
    try {
      const resized = await resizePhotoForUpload(file);
      const res = await uploadEmployeePhoto(targetId, resized);
      setLocalPhotoUrl(res.photoUrl);
      await invalidatePhotoCaches();
      onUpdated?.(res.photoUrl);
    } catch (err: any) {
      const apiMsg = err?.response?.data?.message;
      setErrorMsg(
        apiMsg ||
          (err instanceof Error ? err.message : null) ||
          t('profile.photo.uploadFailed', { defaultValue: 'Failed to upload photo.' })
      );
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async () => {
    setErrorMsg(null);
    setBusy(true);
    try {
      await deleteEmployeePhoto(targetId);
      setLocalPhotoUrl(null);
      await invalidatePhotoCaches();
      onUpdated?.(null);
    } catch (err: any) {
      const apiMsg = err?.response?.data?.message;
      setErrorMsg(
        apiMsg ||
          t('profile.photo.removeFailed', { defaultValue: 'Failed to remove photo.' })
      );
    } finally {
      setBusy(false);
    }
  };

  const isOnPrimary = variant === 'onPrimary';

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-3">
        <Avatar
          name={name}
          src={effectivePhotoUrl}
          size="md"
          className={isOnPrimary ? 'border-white/40' : undefined}
        />
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={inputRef}
            type="file"
            accept=".jpg,.jpeg,.png,image/jpeg,image/png"
            onChange={handleFileChange}
            className="hidden"
            aria-label={t('profile.photo.upload', { defaultValue: 'Change photo' })}
          />
          <Button
            type="button"
            size="sm"
            variant={isOnPrimary ? 'secondary' : 'outline'}
            disabled={busy}
            onClick={() => inputRef.current?.click()}
            className={
              isOnPrimary
                ? 'min-h-[36px] bg-white text-[#16233f] hover:bg-white/90 font-semibold gap-1.5 text-xs'
                : 'min-h-[36px] gap-1.5 text-xs'
            }
          >
            <Camera className="h-3.5 w-3.5" />
            {t('profile.photo.upload', { defaultValue: 'Change photo' })}
          </Button>

          {effectivePhotoUrl && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={handleRemove}
              className={
                isOnPrimary
                  ? 'min-h-[36px] text-white/90 hover:bg-white/15 hover:text-white gap-1 text-xs'
                  : 'min-h-[36px] text-destructive hover:text-destructive gap-1 text-xs'
              }
            >
              <Trash2 className="h-3.5 w-3.5" />
              {t('profile.photo.remove', { defaultValue: 'Remove' })}
            </Button>
          )}
        </div>
      </div>

      {errorMsg && (
        <p
          className={
            isOnPrimary
              ? 'text-[11px] text-amber-200 font-medium'
              : 'text-[11px] text-destructive font-medium'
          }
        >
          {errorMsg}
        </p>
      )}
    </div>
  );
}

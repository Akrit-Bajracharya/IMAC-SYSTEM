import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { RefreshCw, Search, UserCheck, X } from 'lucide-react';
import { fetchDirectoryEmployees } from '../../api/directory.js';
import { filterManagerCandidates } from '../../lib/userProfileHelpers.js';
import { Button } from '../ui/button.js';
import { Input } from '../ui/input.js';

interface ActiveManagerPickerProps {
  value: string | null;
  onChange: (userId: string | null) => void;
  excludeUserId?: string;
  disabled?: boolean;
  inputId?: string;
}

export function ActiveManagerPicker({
  value,
  onChange,
  excludeUserId,
  disabled = false,
  inputId = 'manager-picker-search',
}: ActiveManagerPickerProps) {
  const { t } = useTranslation();
  const [searchQuery, setSearchQuery] = useState('');

  const directoryQuery = useQuery({
    queryKey: ['employees', 'directory', 'active-managers'],
    queryFn: () => fetchDirectoryEmployees(),
    staleTime: 60 * 1000,
  });

  const selectedCandidate = useMemo(() => {
    if (!value || !directoryQuery.data) return null;
    return directoryQuery.data.find((emp) => emp.id === value) ?? null;
  }, [directoryQuery.data, value]);

  const candidates = useMemo(() => {
    if (!directoryQuery.data) return [];
    return filterManagerCandidates(directoryQuery.data, searchQuery, excludeUserId);
  }, [directoryQuery.data, searchQuery, excludeUserId]);

  return (
    <div className="space-y-2 rounded-lg border p-3 bg-muted/20">
      {/* Current selection & Clear control */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-1.5 min-w-0">
          <UserCheck className="h-3.5 w-3.5 text-primary shrink-0" />
          {selectedCandidate ? (
            <span className="font-medium text-foreground truncate">
              {selectedCandidate.displayName}
              {selectedCandidate.username ? ` (@${selectedCandidate.username})` : ''}
            </span>
          ) : value ? (
            <span className="text-muted-foreground truncate">
              {t('admin.users.managerPicker.unknownSelected')}
            </span>
          ) : (
            <span className="text-muted-foreground">
              {t('admin.users.managerPicker.noneSelected')}
            </span>
          )}
        </div>

        {value && !disabled && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => onChange(null)}
            className="h-6 px-2 text-xs gap-1"
          >
            <X className="h-3 w-3" />
            {t('admin.users.managerPicker.clear')}
          </Button>
        )}
      </div>

      {/* Search active users */}
      <div className="relative">
        <Search className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
        <Input
          id={inputId}
          type="text"
          value={searchQuery}
          disabled={disabled}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder={t('admin.users.managerPicker.searchPlaceholder')}
          className="pl-8 h-8 text-xs"
        />
      </div>

      {/* Error / Loading / Candidates list */}
      {directoryQuery.error ? (
        <div className="flex items-center justify-between gap-2 rounded border border-destructive/30 bg-destructive/5 px-2.5 py-2 text-xs">
          <span className="text-destructive">
            {t('admin.users.managerPicker.loadError')}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              void directoryQuery.refetch();
            }}
            className="h-6 px-2 text-xs gap-1"
          >
            <RefreshCw className="h-3 w-3" />
            {t('common.retry')}
          </Button>
        </div>
      ) : directoryQuery.isLoading ? (
        <p className="text-xs text-muted-foreground py-1">
          {t('common.loading')}
        </p>
      ) : candidates.length === 0 ? (
        <p className="text-xs text-muted-foreground py-1">
          {t('admin.users.managerPicker.noMatches')}
        </p>
      ) : (
        <div className="max-h-36 overflow-y-auto divide-y rounded border bg-background">
          {candidates.map((candidate) => {
            const isSelected = candidate.id === value;
            return (
              <button
                key={candidate.id}
                type="button"
                disabled={disabled}
                onClick={() => onChange(candidate.id)}
                className={`w-full text-left px-2.5 py-1.5 text-xs flex items-center justify-between gap-2 transition-colors hover:bg-accent ${
                  isSelected ? 'bg-primary/10 font-semibold text-primary' : ''
                }`}
              >
                <span className="truncate">{candidate.displayName}</span>
                {candidate.username ? (
                  <span className="text-muted-foreground shrink-0">
                    @{candidate.username}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

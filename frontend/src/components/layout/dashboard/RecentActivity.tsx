import React from 'react';
import { AlertCircle, CheckCircle, Info, Mic } from 'lucide-react';
import type { ActivityItem } from '../../../types/stt';

interface RecentActivityProps {
  activities: ActivityItem[];
}

function formatRelativeTime(iso: string): string {
  const diffSec = Math.max(
    0,
    Math.floor((Date.now() - new Date(iso).getTime()) / 1000),
  );
  if (diffSec < 10) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins} min${mins === 1 ? '' : 's'} ago`;
  const hrs = Math.floor(mins / 60);
  return `${hrs} hr${hrs === 1 ? '' : 's'} ago`;
}

export const RecentActivity: React.FC<RecentActivityProps> = ({ activities }) => {
  const iconForKind = (kind: ActivityItem['kind']) => {
    switch (kind) {
      case 'recording':
        return { Icon: Mic, color: 'text-red-500', bgColor: 'bg-red-50 dark:bg-[#3b1d32]' };
      case 'success':
        return { Icon: CheckCircle, color: 'text-blue-600 dark:text-blue-300', bgColor: 'bg-blue-50 dark:bg-[#1c3964]' };
      case 'error':
        return { Icon: AlertCircle, color: 'text-amber-600', bgColor: 'bg-amber-50 dark:bg-[#392d20]' };
      default:
        return { Icon: Info, color: 'text-blue-500', bgColor: 'bg-blue-50 dark:bg-[#1c3964]' };
    }
  };

  return (
    <div className="flex flex-col rounded-3xl border border-[#d8e5fc] dark:border-[#294269] bg-white/90 dark:bg-[#102443]/95 p-5 shadow-[0_10px_34px_#1e56be0a]">
      <h3 className="sr-only">
        Recent Activity
      </h3>

      <div className="relative flex-1">
        <div className="absolute bottom-0 left-[19px] top-2 w-px bg-gray-100 dark:bg-[#345179]" />

        <div className="space-y-6">
          {activities.slice(0, 6).map((activity) => {
            const { Icon, color, bgColor } = iconForKind(activity.kind);
            return (
              <div key={activity.id} className="relative flex gap-4">
                <div
                  className={`relative z-10 flex h-10 w-10 shrink-0 items-center justify-center rounded-full border-4 border-white dark:border-[#102443] ${bgColor} ${color}`}
                >
                  <Icon className="h-4 w-4" />
                </div>
                <div className="flex min-w-0 flex-col pt-2 wrap-anywhere">
                  <span className="text-sm font-medium text-slate-900 dark:text-[#edf5ff]">
                    {activity.title}
                  </span>
                  <span className="text-xs text-slate-500 dark:text-[#a8bfdf]">
                    {formatRelativeTime(activity.timestamp)}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

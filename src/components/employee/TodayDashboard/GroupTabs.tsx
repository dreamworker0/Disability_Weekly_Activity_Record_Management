import React, { memo } from 'react';

interface GroupTabsProps {
  myGroups: string[];
  selectedGroup: string | null;
  onSelectGroup: (group: string | null) => void;
}

export default memo(function GroupTabs({ myGroups, selectedGroup, onSelectGroup }: GroupTabsProps) {
  if (myGroups.length < 2) return null;

  return (
    <div className="flex gap-2 flex-wrap">
      <button
        onClick={() => onSelectGroup(null)}
        className={`px-4 py-2 min-h-[48px] inline-flex items-center justify-center rounded-full text-sm font-semibold transition-all duration-200 border ${
          selectedGroup === null
            ? 'bg-primary-500 text-white border-primary-500 shadow-md shadow-primary-200 dark:shadow-primary-900/30'
            : 'bg-white dark:bg-surface-800 text-surface-600 dark:text-surface-400 border-surface-200 dark:border-surface-700 hover:border-primary-300 dark:hover:border-primary-700 hover:text-primary-600 dark:hover:text-primary-400'
        }`}
      >
        전체
      </button>
      {myGroups.sort().map(group => (
        <button
          key={group}
          onClick={() => onSelectGroup(group)}
          className={`px-4 py-2 min-h-[48px] inline-flex items-center justify-center rounded-full text-sm font-semibold transition-all duration-200 border ${
            selectedGroup === group
              ? 'bg-primary-500 text-white border-primary-500 shadow-md shadow-primary-200 dark:shadow-primary-900/30'
              : 'bg-white dark:bg-surface-800 text-surface-600 dark:text-surface-400 border-surface-200 dark:border-surface-700 hover:border-primary-300 dark:hover:border-primary-700 hover:text-primary-600 dark:hover:text-primary-400'
          }`}
        >
          {group}반
        </button>
      ))}
    </div>
  );
});

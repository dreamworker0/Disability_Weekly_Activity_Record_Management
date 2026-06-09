import { useState } from 'react';
import { Plus, X } from 'lucide-react';
import type { User } from '../../../types/user';

export default function StaffMultiSelect({
  value,
  staffs,
  onChange,
}: {
  value: string[];
  staffs: User[];
  onChange: (newIds: string[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');

  const selectedStaffs = staffs.filter(s => value.includes(s.id));
  const unselectedStaffs = staffs.filter(
    s => !value.includes(s.id) && s.name.includes(search)
  );

  const handleAdd = (staffId: string) => {
    onChange([...value, staffId]);
    setSearch('');
    setOpen(false);
  };

  const handleRemove = (staffId: string) => {
    onChange(value.filter(id => id !== staffId));
  };

  return (
    <div className="space-y-2">
      {/* 선택된 인력 태그 */}
      {selectedStaffs.length > 0 ? (
        <div className="flex flex-wrap gap-1">
          {selectedStaffs.map(s => (
            <span
              key={s.id}
              className="inline-flex items-center gap-1 pl-2 pr-1 py-0.5 bg-primary-50 dark:bg-primary-900/30 border border-primary-100 dark:border-primary-800/40 text-primary-600 dark:text-primary-400 rounded-full text-xs font-medium"
            >
              {s.name}
              <button
                onClick={() => handleRemove(s.id)}
                className="w-3.5 h-3.5 rounded-full flex items-center justify-center hover:bg-primary-200 dark:hover:bg-primary-800/60 transition-colors"
                title="제거"
              >
                <X className="w-2.5 h-2.5" />
              </button>
            </span>
          ))}
        </div>
      ) : (
        <p className="text-xs text-surface-400 dark:text-surface-500">담당 인력 미지정</p>
      )}

      {/* 추가 드롭다운 */}
      <div className="relative">
        <button
          onClick={() => { setOpen(v => !v); setSearch(''); }}
          className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded-lg border border-dashed border-surface-300 dark:border-surface-600 text-xs text-surface-400 dark:text-surface-500 hover:border-primary-400 hover:text-primary-500 dark:hover:border-primary-600 dark:hover:text-primary-400 transition-colors"
        >
          <Plus className="w-3.5 h-3.5" /> 담당인력 추가
        </button>
        {open && (
          <div className="absolute top-full mt-1 left-0 right-0 z-30 bg-white dark:bg-surface-800 border border-surface-200 dark:border-surface-600 rounded-xl shadow-xl overflow-hidden">
            <div className="p-2 border-b border-surface-100 dark:border-surface-700">
              <input
                type="text"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="이름 검색..."
                className="input text-sm py-1 w-full"
                autoFocus
              />
            </div>
            <div className="max-h-40 overflow-y-auto">
              {unselectedStaffs.length === 0 ? (
                <p className="text-xs text-surface-400 text-center py-3">
                  {staffs.length === 0 ? '등록된 인력이 없습니다.' : '모든 인력이 배정되었습니다.'}
                </p>
              ) : (
                unselectedStaffs.map(s => (
                  <button
                    key={s.id}
                    onClick={() => handleAdd(s.id)}
                    className="w-full text-left px-3 py-2 text-sm text-surface-700 dark:text-surface-200 hover:bg-primary-50 dark:hover:bg-primary-900/20 hover:text-primary-600 dark:hover:text-primary-400 transition-colors"
                  >
                    {s.name}
                  </button>
                ))
              )}
            </div>
            <div className="p-2 border-t border-surface-100 dark:border-surface-700">
              <button
                onClick={() => setOpen(false)}
                className="w-full text-xs text-surface-400 hover:text-surface-600 py-1"
              >
                닫기
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

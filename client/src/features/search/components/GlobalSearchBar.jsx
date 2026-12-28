import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search, X } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../../lib/axios.js';
import { useAuth } from '../../auth/api/AuthContext.jsx';

export function GlobalSearchBar() {
  const { user } = useAuth();
  const isAdmin = user?.role === 'admin';
  const isTeacher = user?.role === 'teacher';

  const [input, setInput] = useState('');
  const [debounced, setDebounced] = useState('');
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(input.trim()), 300);
    return () => clearTimeout(t);
  }, [input]);

  useEffect(() => {
    const onDocClick = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
    };
    const onKeyDown = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  const enabled = (isAdmin || isTeacher) && debounced.length >= 2;
  const searchQuery = useQuery({
    queryKey: ['global-search', user?.id || user?._id || '', debounced],
    queryFn: async () => (await apiClient.get('/search', { params: { q: debounced } })).data,
    enabled,
    staleTime: 15 * 1000,
  });

  if (!isAdmin && !isTeacher) return null;

  const data = searchQuery.data || {};
  const groups = [
    {
      label: 'Students',
      items: (data.students || []).map((u) => ({
        id: u.id,
        title: u.name,
        sub: u.admissionNo || u.username,
        to: isAdmin ? `/admin/users/${u.id}` : `/teacher/students/${u.id}`,
      })),
    },
    {
      label: 'Parents',
      items: (data.parents || []).map((u) => ({
        id: u.id,
        title: u.name,
        sub: isAdmin ? u.username : 'Parent',
        to: isAdmin ? `/admin/users/${u.id}` : '/teacher/students',
      })),
    },
    {
      label: 'Teachers',
      items: (data.teachers || []).map((u) => ({
        id: u.id,
        title: u.name,
        sub: u.username,
        to: `/admin/users/${u.id}`,
      })),
    },
    {
      label: 'Batches',
      items: (data.batches || []).map((b) => ({
        id: b.id,
        title: b.name,
        sub: `${b.courseName} · ${b.medium} · ${b.academicYear}`,
        to: isAdmin ? `/admin/batches/${b.id}` : `/teacher/batches/${b.id}`,
      })),
    },
    {
      label: 'Courses',
      items: (data.courses || []).map((c) => ({
        id: c.id,
        title: `${c.name}${c.stream ? ` · ${c.stream}` : ''}`,
        sub: c.medium,
        to: isAdmin ? '/admin/academics' : '/teacher/batches',
      })),
    },
    {
      label: 'Subjects',
      items: (data.subjects || []).map((s) => ({
        id: s.id,
        title: s.name,
        sub: `${s.courseName} · ${s.medium}`,
        to: isAdmin ? `/admin/subjects/${s.id}/syllabus` : `/syllabus/${s.id}`,
      })),
    },
  ].filter((g) => g.items.length > 0);

  return (
    <div ref={wrapRef} className="relative w-full max-w-xs sm:max-w-sm">
      <div className="relative">
        <Search
          className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted"
          aria-hidden="true"
        />
        <input
          type="search"
          aria-label="Global search"
          placeholder="Search students, batches..."
          value={input}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setInput(e.target.value);
            setOpen(true);
          }}
          className="h-9 w-full rounded-input border border-border bg-bg pl-9 pr-8 text-sm text-text placeholder:text-muted focus:border-primary focus:outline-none"
        />
        {input && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => {
              setInput('');
              setDebounced('');
            }}
            className="absolute right-2 top-1/2 -translate-y-1/2 text-muted hover:text-text cursor-pointer"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
      </div>

      {open && debounced.length >= 2 && (
        <div
          role="listbox"
          className="absolute left-0 right-0 top-11 z-40 max-h-80 overflow-y-auto rounded-card border border-border bg-surface p-2 shadow-lg"
        >
          {searchQuery.isPending ? (
            <p className="px-3 py-2 text-xs text-muted">Searching...</p>
          ) : searchQuery.isError ? (
            <p className="px-3 py-2 text-xs text-danger">Search failed. Try again.</p>
          ) : groups.length === 0 ? (
            <p className="px-3 py-2 text-xs text-muted">No matches for &ldquo;{debounced}&rdquo;.</p>
          ) : (
            <div className="space-y-2">
              {groups.map((g) => (
                <div key={g.label}>
                  <p className="px-2 pb-1 text-[11px] font-semibold uppercase tracking-wide text-muted">
                    {g.label}
                  </p>
                  <ul className="space-y-0.5">
                    {g.items.map((item) => (
                      <li key={`${g.label}-${item.id}`}>
                        <Link
                          to={item.to}
                          onClick={() => setOpen(false)}
                          className="block rounded-input px-2.5 py-1.5 hover:bg-bg transition-colors"
                        >
                          <p className="text-sm font-medium text-text truncate">{item.title}</p>
                          {item.sub && <p className="text-xs text-muted truncate">{item.sub}</p>}
                        </Link>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

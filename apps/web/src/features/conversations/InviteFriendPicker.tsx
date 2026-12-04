import { GROUP_MEMBER_LIMIT } from '../../../../../packages/contracts/src/group-size';
import { useMemo, useState } from 'react';
import { Avatar } from '../../components/Avatar';
import { normalizeNameSearch } from '../../lib/normalize-name-search';
import type { Peer } from '../../lib/types';
import type { Member } from './types';

const pageSize = 20;

export function InviteFriendPicker({
  capacity = GROUP_MEMBER_LIMIT,
  friends,
  members,
  busy,
  onAdd,
}: {
  capacity?: number;
  friends: Peer[];
  members: Member[];
  busy: boolean;
  onAdd: (peer: Peer) => Promise<void>;
}) {
  const [query, setQuery] = useState('');
  const [limit, setLimit] = useState(pageSize);
  const candidates = useMemo(() => {
    const existing = new Set(members.map((member) => member.user.id));
    return friends
      .filter((peer) => !existing.has(peer.id))
      .map((peer) => ({
        peer,
        searchName: normalizeNameSearch(peer.displayName),
      }));
  }, [friends, members]);
  if (members.length >= capacity)
    return <p className="hint">Nhóm đã đủ {capacity} thành viên.</p>;
  if (!candidates.length)
    return <p className="hint">Tất cả bạn bè của bạn đã có trong nhóm.</p>;
  const term = normalizeNameSearch(query);
  const matches = candidates.filter((candidate) =>
    candidate.searchName.includes(term),
  );

  return (
    <section className="invite-friend-picker" aria-label="Mời thành viên">
      <label>
        Mời thành viên
        <input
          type="search"
          placeholder="Tìm bạn theo tên…"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setLimit(pageSize);
          }}
        />
      </label>
      <p className="hint" role="status">
        {matches.length
          ? `${matches.length} bạn bè`
          : 'Không tìm thấy bạn bè phù hợp.'}
      </p>
      {matches.length > 0 && (
        <ul className="people-list invite-friend-results">
          {matches.slice(0, limit).map(({ peer }) => (
            <li key={peer.id}>
              <span className="peer-avatar" aria-hidden="true">
                <Avatar peer={peer} />
              </span>
              <strong>{peer.displayName}</strong>
              <button
                type="button"
                className="secondary"
                disabled={busy}
                aria-label={`Thêm ${peer.displayName} vào nhóm`}
                onClick={() => void onAdd(peer)}
              >
                Thêm
              </button>
            </li>
          ))}
        </ul>
      )}
      {limit < matches.length && (
        <button
          type="button"
          className="secondary"
          onClick={() => setLimit((value) => value + pageSize)}
        >
          Xem thêm bạn bè
        </button>
      )}
    </section>
  );
}

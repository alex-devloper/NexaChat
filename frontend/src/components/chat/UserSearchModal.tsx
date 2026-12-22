import { useEffect, useState } from "react";

import Icon from "../Icon";
import { api, mediaUrl } from "../../lib/api";

export type FoundUser = {
  userId: string;
  name: string;
  username?: string;
  profilePic?: string;
};

type Props = {
  onClose: () => void;
  onPick: (user: FoundUser) => void;
};

/** Global search for new people (not only existing chats). */
export default function UserSearchModal({ onClose, onPick }: Props) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<FoundUser[]>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Live suggestions while typing (debounced).
  useEffect(() => {
    const q = query.trim();

    if (q.length < 2) {
      setResults([]);
      setLoading(false);
      setSearched(false);
      setNotFound(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setNotFound(false);

    const timer = window.setTimeout(() => {
      api
        .get("/api/auth/suggest", { params: { q } })
        .then((res) => {
          if (cancelled) return;
          setResults(res.data?.users || []);
          setSearched(true);
        })
        .catch(() => {
          if (!cancelled) {
            setResults([]);
            setSearched(true);
          }
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query]);

  const searchExact = async () => {
    const q = query.trim().replace(/^@/, "");
    if (!q || loading) return;

    setLoading(true);
    setNotFound(false);

    try {
      const res = await api.get(`/api/auth/search/${encodeURIComponent(q)}`);
      setResults([res.data.user]);
      setSearched(true);
    } catch {
      setResults([]);
      setSearched(true);
      setNotFound(true);
    } finally {
      setLoading(false);
    }
  };

  const q = query.trim();

  return (
    <div className="user-find-backdrop" onClick={onClose}>
      <div
        className="user-find-modal"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-label="Find new users"
      >
        <div className="user-find-head">
          <strong>Find new users</strong>
          <button type="button" onClick={onClose} aria-label="Close">
            <Icon name="close" size={15} />
          </button>
        </div>

        <div className="user-find-search">
          <input
            className="user-find-input"
            placeholder="Search name or username…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setNotFound(false);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") void searchExact();
            }}
            autoComplete="off"
            autoFocus
          />

          <button
            type="button"
            className="user-find-btn"
            onClick={() => void searchExact()}
            disabled={!q || loading}
          >
            Search
          </button>
        </div>

        {q.length < 2 && (
          <div className="user-find-note">
            Type a name or username to find new people.
          </div>
        )}

        {q.length >= 2 && loading && results.length === 0 && (
          <div className="user-find-note">Searching…</div>
        )}

        {q.length >= 2 && !loading && searched && results.length === 0 && (
          <div className="user-find-note">
            {notFound ? "User not found" : "No users found"}
          </div>
        )}

        {results.length > 0 && (
          <div className="user-find-results">
            {results.map((user) => (
              <button
                key={user.userId}
                type="button"
                className="user-find-row"
                onClick={() => onPick(user)}
              >
                <div className="user-find-avatar">
                  {user.profilePic ? (
                    <img src={mediaUrl(user.profilePic)} alt="" />
                  ) : (
                    <Icon name="user" size={17} />
                  )}
                </div>

                <div style={{ minWidth: 0, flex: 1, textAlign: "left" }}>
                  <div className="user-find-name">{user.name}</div>
                  <div className="user-find-username">
                    {user.username ? `@${user.username}` : ""}
                  </div>
                </div>

                <span className="user-find-chat">Chat</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

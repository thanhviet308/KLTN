import { useState } from 'react';
import { Crown, Users } from 'lucide-react';
import {
  CHESS_PIECES,
  GAME_INFO,
  GAME_GUIDES,
  GROUP_TURN_GUIDE,
  getDefaultTurnLimitSeconds,
  memoryCard,
  XIANGQI_PIECES,
  type CaroSession,
  type GameCategory,
  type GameType,
} from './game-rules';

export function renderCellContent(
  gameType: GameType,
  value: number,
  sessionId: string,
) {
  if (gameType === 'group_truth_dare') {
    if (!value) {
      return (
        <span className="memory-card-back" aria-hidden="true">
          💌
        </span>
      );
    }
    const isDare = value >= 200;
    return (
      <span
        className={`memory-card-face is-matched ${
          isDare ? 'owner-x' : 'owner-o'
        }`}
      >
        <span className="memory-emoji" aria-hidden="true">
          {isDare ? '🔥' : '💬'}
        </span>
        <small>{isDare ? 'Thử thách' : 'Sự thật'}</small>
      </span>
    );
  }

  if (gameType === 'group_lucky_wheel') {
    if (!value) {
      return (
        <span className="treasure-unopened" aria-hidden="true">
          🎁
        </span>
      );
    }
    if (value === 50) {
      return (
        <span className="treasure-tile tile-diamond">
          <span>👑</span>
          <small>+50đ</small>
        </span>
      );
    }
    if (value === 30) {
      return (
        <span className="treasure-tile tile-diamond">
          <span>💎</span>
          <small>+30đ</small>
        </span>
      );
    }
    if (value === 15) {
      return (
        <span className="treasure-tile tile-gold">
          <span>🧧</span>
          <small>+15đ</small>
        </span>
      );
    }
    if (value === 10) {
      return (
        <span className="treasure-tile tile-gold">
          <span>🍀</span>
          <small>+10đ</small>
        </span>
      );
    }
    if (value === -15) {
      return (
        <span className="treasure-tile tile-bomb">
          <span>🌀</span>
          <small>-15đ</small>
        </span>
      );
    }
    return (
      <span className="treasure-tile tile-radar">
        <span>🐸</span>
        <small>0đ</small>
      </span>
    );
  }

  if (gameType === 'group_spy_hunt') {
    if (!value) {
      return (
        <span className="treasure-unopened" aria-hidden="true">
          🏢
        </span>
      );
    }
    if (value === 30) {
      return (
        <span className="treasure-tile tile-diamond">
          <span>🕵️</span>
          <small>+5đ</small>
        </span>
      );
    }
    if (value === 20) {
      return (
        <span className="treasure-tile tile-gold">
          <span>📂</span>
          <small>+2đ</small>
        </span>
      );
    }
    if (value === -10) {
      return (
        <span className="treasure-tile tile-bomb">
          <span>🚨</span>
          <small>-2đ</small>
        </span>
      );
    }
    const clue = Math.max(0, value - 10);
    return (
      <span className={`treasure-tile tile-radar radar-${clue}`}>
        <strong>{clue}</strong>
        <small>tình báo</small>
      </span>
    );
  }

  if (gameType === 'memory_match') {
    if (!value) {
      return (
        <span className="memory-card-back" aria-hidden="true">
          ✦
        </span>
      );
    }
    const iconId = value > 10 ? value - 10 : value;
    const item = memoryCard(sessionId, iconId) ?? { emoji: '⭐', label: 'Thẻ' };
    return (
      <span
        className={`memory-card-face ${value <= 8 ? 'is-matched' : 'is-temp'}`}
      >
        <span className="memory-emoji" aria-hidden="true">
          {item.emoji}
        </span>
        <small>{item.label}</small>
      </span>
    );
  }

  if (gameType === 'treasure_hunt') {
    if (!value) {
      return (
        <span className="treasure-unopened" aria-hidden="true">
          ⛏️
        </span>
      );
    }
    if (value === 30) {
      return (
        <span className="treasure-tile tile-diamond">
          <span>💎</span>
          <small>+4đ</small>
        </span>
      );
    }
    if (value === 20) {
      return (
        <span className="treasure-tile tile-gold">
          <span>💰</span>
          <small>+2đ</small>
        </span>
      );
    }
    if (value === -10) {
      return (
        <span className="treasure-tile tile-bomb">
          <span>💣</span>
          <small>-2đ</small>
        </span>
      );
    }
    const clue = Math.max(0, value - 10);
    return (
      <span className={`treasure-tile tile-radar radar-${clue}`}>
        <strong>{clue}</strong>
        <small>kho báu</small>
      </span>
    );
  }

  if (gameType === 'sudoku_duel') {
    if (!value) {
      return <span className="sudoku-empty-mark">?</span>;
    }
    const num = value > 20 ? value - 20 : value > 10 ? value - 10 : value;
    const solver = value > 20 ? 'o' : value > 10 ? 'x' : 'given';
    return <span className={`sudoku-cell-num solver-${solver}`}>{num}</span>;
  }

  if (!value) return null;

  if (gameType === 'connect_four' || gameType === 'othello') {
    return (
      <span className="c4-disc" aria-hidden="true">
        ●
      </span>
    );
  }

  if (gameType === 'xiangqi') {
    const piece = XIANGQI_PIECES[value];
    if (!piece) return null;
    const isRed = value > 0;
    return (
      <span
        className={`xiangqi-token ${isRed ? 'xq-red' : 'xq-black'}`}
        title={piece.name}
      >
        <strong className="xq-hanzi">{piece.hanzi}</strong>
        <small className="xq-viet">{piece.viet}</small>
      </span>
    );
  }

  if (gameType === 'chess') {
    const piece = CHESS_PIECES[value];
    if (!piece) return null;
    const isWhite = value > 0;
    return (
      <span
        className={`chess-token ${isWhite ? 'chess-white' : 'chess-black'}`}
        title={piece.name}
      >
        <span className="chess-glyph" aria-hidden="true">
          {piece.glyph}
        </span>
        <small className="chess-label">{piece.short}</small>
      </span>
    );
  }

  if (gameType === 'checkers') {
    const isRed = value > 0;
    const isKing = Math.abs(value) === 2;
    return (
      <span
        className={`checkers-token ${isRed ? 'ck-red' : 'ck-black'}${
          isKing ? ' ck-king' : ''
        }`}
      >
        {isKing && <Crown size={14} aria-hidden="true" />}
      </span>
    );
  }

  if (gameType === 'co_ganh') {
    return (
      <span
        className={`ganh-token ${value === 1 ? 'ganh-red' : 'ganh-blue'}`}
      />
    );
  }

  return (
    <span className="board-glyph">
      {value === 1 ? 'X' : value === 2 ? 'O' : ''}
    </span>
  );
}

export function XiangqiBoardOverlay() {
  return (
    <svg
      className="board-svg-overlay xiangqi-overlay"
      viewBox="0 0 900 1000"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <rect
        x="50"
        y="50"
        width="800"
        height="900"
        fill="none"
        stroke="#7a5230"
        strokeWidth="5"
      />
      {Array.from({ length: 10 }, (_, r) => (
        <line
          key={`h-${r}`}
          x1="50"
          y1={50 + r * 100}
          x2="850"
          y2={50 + r * 100}
          stroke="#8c6239"
          strokeWidth="2.5"
        />
      ))}
      {Array.from({ length: 7 }, (_, i) => {
        const x = 150 + i * 100;
        return (
          <g key={`v-${i}`}>
            <line
              x1={x}
              y1="50"
              x2={x}
              y2="450"
              stroke="#8c6239"
              strokeWidth="2.5"
            />
            <line
              x1={x}
              y1="550"
              x2={x}
              y2="950"
              stroke="#8c6239"
              strokeWidth="2.5"
            />
          </g>
        );
      })}
      <line
        x1="350"
        y1="50"
        x2="550"
        y2="250"
        stroke="#8c6239"
        strokeWidth="2.5"
      />
      <line
        x1="550"
        y1="50"
        x2="350"
        y2="250"
        stroke="#8c6239"
        strokeWidth="2.5"
      />
      <line
        x1="350"
        y1="750"
        x2="550"
        y2="950"
        stroke="#8c6239"
        strokeWidth="2.5"
      />
      <line
        x1="550"
        y1="750"
        x2="350"
        y2="950"
        stroke="#8c6239"
        strokeWidth="2.5"
      />
      <rect x="53" y="452" width="794" height="96" fill="#dfbe8a" />
      <text
        x="250"
        y="512"
        textAnchor="middle"
        fill="#6e4726"
        fontSize="34"
        fontWeight="700"
      >
        楚 河 · SỞ HÀ
      </text>
      <text
        x="650"
        y="512"
        textAnchor="middle"
        fill="#6e4726"
        fontSize="34"
        fontWeight="700"
      >
        HÁN GIỚI · 漢 界
      </text>
    </svg>
  );
}

export function CoGanhBoardOverlay() {
  return (
    <svg
      className="board-svg-overlay coganh-overlay"
      viewBox="0 0 500 500"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {Array.from({ length: 5 }, (_, i) => {
        const pos = 50 + i * 100;
        return (
          <g key={i}>
            <line
              x1="50"
              y1={pos}
              x2="450"
              y2={pos}
              stroke="#8c6239"
              strokeWidth="3"
            />
            <line
              x1={pos}
              y1="50"
              x2={pos}
              y2="450"
              stroke="#8c6239"
              strokeWidth="3"
            />
          </g>
        );
      })}
      <line
        x1="50"
        y1="50"
        x2="450"
        y2="450"
        stroke="#8c6239"
        strokeWidth="3"
      />
      <line
        x1="450"
        y1="50"
        x2="50"
        y2="450"
        stroke="#8c6239"
        strokeWidth="3"
      />
      <line
        x1="250"
        y1="50"
        x2="50"
        y2="250"
        stroke="#8c6239"
        strokeWidth="3"
      />
      <line
        x1="250"
        y1="50"
        x2="450"
        y2="250"
        stroke="#8c6239"
        strokeWidth="3"
      />
      <line
        x1="50"
        y1="250"
        x2="250"
        y2="450"
        stroke="#8c6239"
        strokeWidth="3"
      />
      <line
        x1="450"
        y1="250"
        x2="250"
        y2="450"
        stroke="#8c6239"
        strokeWidth="3"
      />
    </svg>
  );
}

export function GameMiniIllustration({ gameType }: { gameType: GameType }) {
  if (gameType === 'group_bomb_pass') {
    return (
      <div className="game-catalog-symbol symbol-pirate" aria-hidden="true">
        <div className="mini-pirate-icon">
          <span>💣</span>
          <small>✂️⚡</small>
        </div>
      </div>
    );
  }
  if (gameType === 'group_truth_dare') {
    return (
      <div className="game-catalog-symbol symbol-rps" aria-hidden="true">
        <div className="mini-rps-icons">
          <span>💬</span>
          <span>🔥</span>
        </div>
      </div>
    );
  }
  if (gameType === 'group_lucky_wheel') {
    return (
      <div className="game-catalog-symbol symbol-memory" aria-hidden="true">
        <div className="mini-grid-memory">
          <span>👑</span>
          <span>🧧</span>
          <span>🍀</span>
          <span>💎</span>
        </div>
      </div>
    );
  }
  if (gameType === 'group_spy_hunt') {
    return (
      <div className="game-catalog-symbol symbol-treasure" aria-hidden="true">
        <div className="mini-grid-treasure">
          <span>🕵️</span>
          <span>📡</span>
          <span>📂</span>
          <span>🚨</span>
        </div>
      </div>
    );
  }
  if (gameType === 'group_heist_vault') {
    return (
      <div className="game-catalog-symbol symbol-sudoku" aria-hidden="true">
        <div className="mini-grid-sudoku">
          <span>🔒</span>
          <span>🔓</span>
          <span>▲</span>
          <span>▼</span>
        </div>
      </div>
    );
  }
  if (gameType === 'group_quiz_arena') {
    return (
      <div className="game-catalog-symbol symbol-c4" aria-hidden="true">
        <div className="mini-pirate-icon">
          <span>🧠</span>
          <small style={{ color: '#ffd43b', fontWeight: 800 }}>A·B·C</small>
        </div>
      </div>
    );
  }
  if (gameType === 'memory_match') {
    return (
      <div className="game-catalog-symbol symbol-memory" aria-hidden="true">
        <div className="mini-grid-memory">
          <span>🦊</span>
          <span className="down">✦</span>
          <span className="down">✦</span>
          <span>🦊</span>
        </div>
      </div>
    );
  }
  if (gameType === 'treasure_hunt') {
    return (
      <div className="game-catalog-symbol symbol-treasure" aria-hidden="true">
        <div className="mini-grid-treasure">
          <span>💎</span>
          <span>2</span>
          <span>💣</span>
          <span>💰</span>
        </div>
      </div>
    );
  }
  if (gameType === 'rps_showdown') {
    return (
      <div className="game-catalog-symbol symbol-rps" aria-hidden="true">
        <div className="mini-rps-icons">
          <span>✊</span>
          <span>✌️</span>
        </div>
      </div>
    );
  }
  if (gameType === 'pirate_roulette') {
    return (
      <div className="game-catalog-symbol symbol-pirate" aria-hidden="true">
        <div className="mini-pirate-icon">
          <span>🏴‍☠️</span>
          <small>🗡️🛢️</small>
        </div>
      </div>
    );
  }
  if (gameType === 'sudoku_duel') {
    return (
      <div className="game-catalog-symbol symbol-sudoku" aria-hidden="true">
        <div className="mini-grid-sudoku">
          <span>1</span>
          <span className="q">?</span>
          <span>3</span>
          <span>4</span>
        </div>
      </div>
    );
  }
  if (gameType === 'xiangqi') {
    return (
      <div className="game-catalog-symbol symbol-xiangqi" aria-hidden="true">
        <div className="mini-xq-board">
          <span className="xq-mini-token red">帥</span>
          <span className="xq-mini-token black">將</span>
          <span className="xq-mini-token black">車</span>
          <span className="xq-mini-token red">炮</span>
        </div>
      </div>
    );
  }
  if (gameType === 'chess') {
    return (
      <div className="game-catalog-symbol symbol-chess" aria-hidden="true">
        <div className="mini-grid-chess">
          <span className="light">♔</span>
          <span className="dark">♟</span>
          <span className="light">♘</span>
          <span className="dark">♛</span>
        </div>
      </div>
    );
  }
  if (gameType === 'othello') {
    return (
      <div className="game-catalog-symbol symbol-othello" aria-hidden="true">
        <div className="mini-grid-othello">
          <span className="white" />
          <span className="black" />
          <span className="black" />
          <span className="white" />
        </div>
      </div>
    );
  }
  if (gameType === 'checkers') {
    return (
      <div className="game-catalog-symbol symbol-checkers" aria-hidden="true">
        <div className="mini-grid-checkers">
          <span className="sq-l" />
          <span className="sq-d red" />
          <span className="sq-d black" />
          <span className="sq-l" />
        </div>
      </div>
    );
  }
  if (gameType === 'co_ganh') {
    return (
      <div className="game-catalog-symbol symbol-coganh" aria-hidden="true">
        <div className="mini-grid-coganh">
          <span className="blue" />
          <span className="red" />
          <span className="blue" />
        </div>
      </div>
    );
  }
  if (gameType === 'caro') {
    return (
      <div className="game-catalog-symbol symbol-caro" aria-hidden="true">
        <div className="mini-grid-caro">
          <span>X</span>
          <span>O</span>
          <span className="win">X</span>
          <span>O</span>
          <span className="win">X</span>
          <span />
          <span className="win">X</span>
          <span>O</span>
          <span />
        </div>
      </div>
    );
  }
  if (gameType === 'tic_tac_toe') {
    return (
      <div className="game-catalog-symbol symbol-ttt" aria-hidden="true">
        <div className="mini-grid-ttt">
          <span className="x">X</span>
          <span className="o">O</span>
          <span className="x">X</span>
          <span />
          <span className="x">X</span>
          <span className="o">O</span>
          <span className="x">X</span>
          <span />
          <span className="o">O</span>
        </div>
      </div>
    );
  }
  return (
    <div className="game-catalog-symbol symbol-c4" aria-hidden="true">
      <div className="mini-grid-c4">
        <span className="empty" />
        <span className="empty" />
        <span className="gold" />
        <span className="empty" />
        <span className="coral" />
        <span className="gold" />
        <span className="coral" />
        <span className="gold" />
        <span className="gold" />
      </div>
    </div>
  );
}

export function GameCatalog({
  busy,
  isGroup,
  previousGame,
  onBackToPrevious,
  onInvite,
}: {
  busy: boolean;
  isGroup?: boolean;
  previousGame?: CaroSession | null;
  onBackToPrevious?: () => void;
  onInvite: (type: GameType) => void;
}) {
  const [category, setCategory] = useState<GameCategory>('all');
  const entries = (
    Object.entries(GAME_INFO) as [GameType, (typeof GAME_INFO)[GameType]][]
  ).filter(
    ([, meta]) =>
      Boolean(meta.groupOnly) === Boolean(isGroup) &&
      (category === 'all' || meta.category === category),
  );

  const categoryTabs: readonly (readonly [GameCategory, string])[] = isGroup
    ? [
        ['all', 'Tất cả trò chơi nhóm (6)'],
        ['group_party', '🎉 Khuấy động tiệc nhóm (3)'],
        ['group_deduction', '🕵️ Suy luận & Mật mã (2)'],
        ['group_brain', '🧠 Đấu trí tập thể (1)'],
      ]
    : [
        ['all', 'Tất cả (13)'],
        ['party_adventure', '🎉 Tiệc tùng & Phiêu lưu (3)'],
        ['puzzle_memory', '🧠 Trí nhớ & Giải đố (2)'],
        ['strategy', '♟️ Cờ chiến thuật (4)'],
        ['board_line', '⭕ Xếp quân & Lật cờ (4)'],
      ];

  return (
    <div className="game-empty">
      <div className="game-catalog-banner">
        <div>
          <h3>
            {isGroup
              ? '6 Trò chơi tiệc tùng & đấu trí dành riêng cho Nhóm'
              : '13 Trò chơi đa thể loại trực tiếp trong chat 1-1'}
          </h3>
          <p>
            {isGroup
              ? 'Chuyền bom hẹn giờ, Sự thật hay Thử thách, Đua nhân phẩm, Truy tìm gián điệp, Phá két sắt và Đấu trường đố vui — mọi thành viên trong nhóm đều có thể tham gia!'
              : 'Phiêu lưu săn kho báu, lật thẻ trí nhớ, oẳn tù tì tâm lý, đâm thùng hải tặc, giải đố Sudoku hay đấu cờ chiến thuật — đồng bộ thời gian thực giữa hai người bạn!'}
          </p>
        </div>
        {previousGame && onBackToPrevious && (
          <button
            type="button"
            className="game-secondary game-return-btn"
            onClick={onBackToPrevious}
          >
            Xem lại ván vừa đấu
          </button>
        )}
      </div>

      {isGroup && (
        <div className="game-group-notice" role="note">
          <Users size={18} aria-hidden="true" />
          <span>{GROUP_TURN_GUIDE}</span>
        </div>
      )}

      <div className="game-catalog-toolbar">
        <div
          className="game-category-tabs"
          role="tablist"
          aria-label="Phân loại trò chơi"
        >
          {categoryTabs.map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={category === key}
              className={category === key ? 'is-active' : ''}
              onClick={() => setCategory(key)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="game-catalog">
        {entries.map(([type, item]) => (
          <article className={`game-catalog-card game-${type}`} key={type}>
            <div className="game-card-top">
              <GameMiniIllustration gameType={type} />
              <div className="game-invite-copy">
                <div className="game-card-title-row">
                  <h3>{item.name}</h3>
                  <span className="game-card-badge">{item.badge}</span>
                </div>
                <p>{item.description}</p>
              </div>
            </div>
            <GameRules gameType={type} />
            <button
              type="button"
              className="game-primary game-invite-btn"
              disabled={busy}
              onClick={() => onInvite(type)}
            >
              {busy ? 'Đang gửi…' : isGroup ? 'Mở bàn nhóm' : 'Mời chơi'}
            </button>
          </article>
        ))}
      </div>
    </div>
  );
}

export function GameRules({ gameType }: { gameType: GameType }) {
  return (
    <details className="game-rules-details">
      <summary>
        Luật chơi · {getDefaultTurnLimitSeconds(gameType)} giây/lượt
      </summary>
      <p>{GAME_GUIDES[gameType]}</p>
      <p>Hết giờ, bên đang đi thua ván.</p>
    </details>
  );
}

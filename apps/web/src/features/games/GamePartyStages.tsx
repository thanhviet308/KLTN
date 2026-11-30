import { useState } from 'react';
import { GROUP_QUIZ_BANK, RPS_HANDS, type CaroSession } from './game-rules';

export function RpsShowdownStage({
  game,
  myTurn,
  busy,
  xPlayerName,
  oPlayerName,
  onPickHand,
}: {
  game: CaroSession;
  myTurn: boolean;
  busy: boolean;
  xPlayerName: string;
  oPlayerName: string;
  onPickHand: (handIdx: number) => void;
}) {
  const b = game.board ?? [];
  const currentRound = Math.min(5, (b[12] ?? 0) + 1);
  const xLocked = (b[14] ?? 0) === 1;

  return (
    <div className="rps-arena">
      <div className="rps-status-cards">
        <div className={`rps-fighter-box ${xLocked ? 'is-locked' : ''}`}>
          <strong>{xPlayerName}</strong>
          <span>
            {xLocked
              ? '🔒 Đã khóa chiêu bí mật!'
              : game.status === 'active' && game.turn === 'X'
                ? '⏳ Đang chọn chiêu…'
                : 'Sẵn sàng'}
          </span>
        </div>
        <div className="rps-round-badge">
          {game.status === 'active' ? `HIỆP ${currentRound} / 5` : 'KẾT QUẢ'}
        </div>
        <div className="rps-fighter-box">
          <strong>{oPlayerName}</strong>
          <span>
            {game.status === 'active' && game.turn === 'O'
              ? '⚡ Đang ra chiêu quyết định…'
              : 'Chờ mở chiêu'}
          </span>
        </div>
      </div>

      {game.status === 'active' && (
        <div className="rps-hand-choices">
          {[0, 1, 2].map((idx) => {
            const hand = RPS_HANDS[idx + 1]!;
            return (
              <button
                key={idx}
                type="button"
                className="rps-hand-btn"
                disabled={busy || !myTurn}
                onClick={() => onPickHand(idx)}
              >
                <span className="rps-hand-emoji" aria-hidden="true">
                  {hand.emoji}
                </span>
                <strong>{hand.name}</strong>
                <small>{hand.desc}</small>
              </button>
            );
          })}
        </div>
      )}

      <div className="rps-history">
        <h4>Lịch sử các hiệp đấu</h4>
        <div className="rps-history-grid">
          {Array.from({ length: 5 }, (_, i) => {
            const xHand = b[2 + i * 2] ?? 0;
            const oHand = b[2 + i * 2 + 1] ?? 0;
            const played = xHand > 0 && oHand > 0;
            return (
              <div
                key={i}
                className={`rps-history-item ${played ? 'is-played' : ''}`}
              >
                <small>Hiệp {i + 1}</small>
                {played ? (
                  <div className="rps-history-hands">
                    <span>{RPS_HANDS[xHand]?.emoji}</span>
                    <em>vs</em>
                    <span>{RPS_HANDS[oHand]?.emoji}</span>
                  </div>
                ) : (
                  <span className="rps-history-pending">—</span>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

export function PirateRouletteStage({
  game,
  myTurn,
  busy,
  onStabSlot,
}: {
  game: CaroSession;
  myTurn: boolean;
  busy: boolean;
  onStabSlot: (slot: number) => void;
}) {
  const b = game.board ?? [];
  const popped = b.slice(0, 20).includes(-9);

  return (
    <div className="pirate-arena">
      <div className={`pirate-barrel-hero ${popped ? 'is-popped' : ''}`}>
        <div className="pirate-avatar-wrap" aria-hidden="true">
          <span className="pirate-character">{popped ? '🏴‍☠️💥' : '🏴‍☠️'}</span>
          <span className="pirate-barrel-body">🛢️</span>
        </div>
        <div className="pirate-barrel-copy">
          <strong>
            {popped
              ? 'BÙM! Hải Tặc đã bật tung khỏi thùng rượu!'
              : 'Thùng Rượu Hải Tặc (20 khe cắm kiếm)'}
          </strong>
          <small>
            {popped
              ? 'Khe bẫy đã bị kích hoạt!'
              : `Đã cắm ${game.moveCount}/20 thanh kiếm · Chỉ có 1 khe bẫy duy nhất!`}
          </small>
        </div>
      </div>

      <div
        className="pirate-slots-grid"
        role="grid"
        aria-label="Các khe cắm kiếm trên thùng rượu"
      >
        {Array.from({ length: 20 }, (_, slot) => {
          const val = b[slot] ?? 0;
          const isTrap = val === -9;
          const isBonus = val === 3 || val === 4;
          const isUsed = val !== 0;

          return (
            <button
              key={slot}
              type="button"
              className={[
                'pirate-slot-btn',
                isTrap ? 'is-trap' : '',
                isBonus ? 'is-bonus' : '',
                isUsed ? 'is-used' : 'is-available',
              ]
                .filter(Boolean)
                .join(' ')}
              disabled={busy || !myTurn || isUsed}
              onClick={() => onStabSlot(slot)}
            >
              <span className="pirate-slot-icon" aria-hidden="true">
                {isTrap ? '💥' : isBonus ? '🌟' : isUsed ? '🗡️' : '🕳️'}
              </span>
              <small>
                {isTrap
                  ? 'BẪY!'
                  : isBonus
                    ? '+25 Vàng'
                    : isUsed
                      ? 'An toàn'
                      : `Khe #${slot + 1}`}
              </small>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function GroupBombPassStage({
  game,
  myTurn,
  busy,
  onCutWire,
}: {
  game: CaroSession;
  myTurn: boolean;
  busy: boolean;
  onCutWire: (wire: number) => void;
}) {
  const b = game.board ?? [];
  const exploded = b.slice(0, 16).includes(-9);

  return (
    <div className="pirate-arena">
      <div className={`pirate-barrel-hero ${exploded ? 'is-exploded' : ''}`}>
        <div className="pirate-mascot" aria-hidden="true">
          {exploded ? '💥🔥' : '💣⏱️'}
        </div>
        <div className="pirate-barrel-copy">
          <strong>
            {exploded
              ? 'BÙM! Dây ngòi nổ đã bị cắt — Quả bom phát nổ!'
              : 'Bom Hẹn Giờ Nhóm (16 Dây dẫn bí mật)'}
          </strong>
          <p>
            {exploded
              ? 'Ván chơi kết thúc do chạm trúng dây kích nổ!'
              : `Đã cắt ${game.moveCount}/16 sợi dây · Có 4 dây Thưởng (+25đ) và 1 dây Nổ Bom!`}
          </p>
        </div>
      </div>

      <div
        className="pirate-slots-grid bomb-wires-grid"
        role="grid"
        aria-label="Bảng cắt dây bom nhóm"
      >
        {Array.from({ length: 16 }, (_, wire) => {
          const val = b[wire] ?? 0;
          const isTrap = val === -9;
          const isBonus = val === 3 || val === 4;
          const isUsed = val !== 0;

          return (
            <button
              key={wire}
              type="button"
              className={[
                'pirate-slot-btn',
                isTrap ? 'is-trap' : '',
                isBonus ? 'is-bonus' : '',
                isUsed ? 'is-used' : 'is-available',
              ]
                .filter(Boolean)
                .join(' ')}
              disabled={busy || !myTurn || isUsed}
              onClick={() => onCutWire(wire)}
            >
              <span className="pirate-slot-icon" aria-hidden="true">
                {isTrap ? '💥' : isBonus ? '⚡' : isUsed ? '✂️' : '🔌'}
              </span>
              <small>
                {isTrap
                  ? 'NỔ BOM!'
                  : isBonus
                    ? '+25đ'
                    : isUsed
                      ? '+10đ'
                      : `Dây #${wire + 1}`}
              </small>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function GroupHeistVaultStage({
  game,
  myTurn,
  busy,
  onCrackDigit,
}: {
  game: CaroSession;
  myTurn: boolean;
  busy: boolean;
  onCrackDigit: (lockIdx: number, digit: number) => void;
}) {
  const [selectedLock, setSelectedLock] = useState<number>(0);
  const b = game.board ?? [];

  return (
    <div className="rps-arena">
      <div className="vault-locks-grid">
        {Array.from({ length: 4 }, (_, idx) => {
          const lockVal = b[idx] ?? 0;
          const hint = b[4 + idx] ?? 0;
          const lastGuess = b[8 + idx] ?? 0;
          const cracked = lockVal > 0;
          const digit =
            lockVal > 20 ? lockVal - 20 : lockVal > 10 ? lockVal - 10 : 0;
          const isSelected = !cracked && selectedLock === idx;

          return (
            <button
              key={idx}
              type="button"
              className={`vault-lock-card ${cracked ? 'is-cracked' : ''} ${
                isSelected ? 'is-selected' : ''
              }`}
              disabled={cracked}
              onClick={() => setSelectedLock(idx)}
            >
              <span className="vault-lock-icon" aria-hidden="true">
                {cracked ? '🔓' : '🔒'}
              </span>
              <strong>Khóa #{idx + 1}</strong>
              <span className="vault-lock-code">
                {cracked
                  ? `Mã: ${digit}`
                  : lastGuess > 0
                    ? `Vừa thử: ${lastGuess}`
                    : 'Chưa mở'}
              </span>
              <small className="vault-lock-hint">
                {cracked
                  ? 'Đã phá khóa (+30đ)'
                  : hint === 1
                    ? '▲ Lớn hơn số vừa thử'
                    : hint === -1
                      ? '▼ Nhỏ hơn số vừa thử'
                      : 'Chọn để thử mã 1–4'}
              </small>
            </button>
          );
        })}
      </div>

      {game.status === 'active' && (
        <div className="sudoku-numpad">
          <span>
            {(b[selectedLock] ?? 0) > 0
              ? 'Ổ khóa này đã mở! Hãy chọn một ổ khóa 🔒 khác ở trên:'
              : `Nhập mật mã thử cho Khóa #${selectedLock + 1} (Đúng +30đ, Sai nhận gợi ý +5đ):`}
          </span>
          <div className="sudoku-numpad-buttons">
            {[1, 2, 3, 4].map((digit) => (
              <button
                key={digit}
                type="button"
                className="sudoku-num-btn"
                disabled={busy || !myTurn || (b[selectedLock] ?? 0) > 0}
                onClick={() => onCrackDigit(selectedLock, digit)}
              >
                {digit}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function GroupQuizArenaStage({
  game,
  myTurn,
  busy,
  onAnswer,
}: {
  game: CaroSession;
  myTurn: boolean;
  busy: boolean;
  onAnswer: (optIdx: number) => void;
}) {
  const b = game.board ?? [];
  const step = Math.min(4, b[2] ?? 0);
  const qIdx = b[3 + step] ?? 0;
  const currentQuiz = GROUP_QUIZ_BANK[qIdx] ?? GROUP_QUIZ_BANK[0]!;
  const lastQIdx = b[8] ?? -1;
  const lastResult = b[10] ?? 0;
  const lastCorrect = b[11] ?? 0;
  const prevQuiz = lastQIdx >= 0 ? GROUP_QUIZ_BANK[lastQIdx] : null;

  return (
    <div className="rps-arena quiz-arena">
      {prevQuiz && (
        <div
          className={`quiz-feedback-bar ${
            lastResult === 1 ? 'is-correct' : 'is-wrong'
          }`}
        >
          {lastResult === 1
            ? `✅ Chính xác (+20đ)! Đáp án câu trước: ${prevQuiz.options[lastCorrect]}`
            : `❌ Chưa đúng! Đáp án đúng câu trước là: ${prevQuiz.options[lastCorrect]}`}
        </div>
      )}

      <div className="quiz-question-box">
        <span className="quiz-step-pill">
          {game.status === 'active'
            ? `CÂU HỎI ${step + 1} / 5`
            : 'HOÀN THÀNH 5 CÂU HỎI'}
        </span>
        <h3>{currentQuiz.question}</h3>
      </div>

      <div className="quiz-options-grid">
        {currentQuiz.options.map((opt, idx) => (
          <button
            key={idx}
            type="button"
            className="quiz-option-btn"
            disabled={busy || !myTurn || game.status !== 'active'}
            onClick={() => onAnswer(idx)}
          >
            <span className="quiz-opt-letter">
              {String.fromCharCode(65 + idx)}
            </span>
            <strong>{opt}</strong>
          </button>
        ))}
      </div>
    </div>
  );
}

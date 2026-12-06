import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Download, QrCode, RefreshCw } from 'lucide-react';
import * as api from '../../lib/api';

interface GroupQrData {
  image: string;
}

const qrCache = new Map<string, GroupQrData>();
api.onSessionClear(() => qrCache.clear());

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return ['Nhóm trò chuyện'];
  const lines: string[] = [];
  let current = words[0]!;
  for (let i = 1; i < words.length; i++) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i]!;
      if (lines.length === maxLines - 1) {
        for (let j = i + 1; j < words.length; j++) {
          const next = `${current} ${words[j]}`;
          if (ctx.measureText(`${next}…`).width <= maxWidth) {
            current = next;
          } else {
            current = `${current}…`;
            return [...lines, current];
          }
        }
      }
    }
  }
  lines.push(current);
  return lines.slice(0, maxLines);
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.closePath();
}

async function renderZaloStyleQrBlob(
  qrDataUrl: string,
  groupName: string,
  memberCount: number,
): Promise<Blob | null> {
  if (typeof document === 'undefined') return null;
  const img = new Image();
  img.crossOrigin = 'anonymous';
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('QR load failed'));
    img.src = qrDataUrl;
  });

  const scale = 2;
  const width = 360;
  const height = 470;
  const canvas = document.createElement('canvas');
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.scale(scale, scale);

  // Outer card background
  const bgGrad = ctx.createLinearGradient(0, 0, 0, height);
  bgGrad.addColorStop(0, '#fdf2e4');
  bgGrad.addColorStop(0.42, '#fffdf9');
  bgGrad.addColorStop(1, '#faf4ec');
  drawRoundedRect(ctx, 0, 0, width, height, 26);
  ctx.fillStyle = bgGrad;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#ead7c3';
  ctx.stroke();

  // Group avatar circle
  const avatarX = width / 2;
  const avatarY = 52;
  const avatarR = 28;
  ctx.beginPath();
  ctx.arc(avatarX, avatarY, avatarR, 0, Math.PI * 2);
  ctx.fillStyle = '#efd9c1';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#fffdf9';
  ctx.stroke();

  const initial = Array.from(groupName.trim())[0]?.toUpperCase() ?? 'N';
  ctx.fillStyle = '#7c3a19';
  ctx.font = '700 22px system-ui, -apple-system, Segoe UI, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(initial, avatarX, avatarY + 1);

  // Group title (up to 2 lines)
  ctx.fillStyle = '#2d1e14';
  ctx.font = '700 17px system-ui, -apple-system, Segoe UI, sans-serif';
  const titleLines = wrapCanvasText(ctx, groupName, width - 56, 2);
  let textY = 98;
  for (const line of titleLines) {
    ctx.fillText(line, width / 2, textY);
    textY += 22;
  }

  // Subtitle
  ctx.fillStyle = '#856f5d';
  ctx.font = '600 12.5px system-ui, -apple-system, Segoe UI, sans-serif';
  ctx.fillText(
    `Nhóm PingPong · ${memberCount} thành viên`,
    width / 2,
    textY + 2,
  );

  // White QR stage
  const stageSize = 236;
  const stageX = (width - stageSize) / 2;
  const stageY = 162;
  drawRoundedRect(ctx, stageX, stageY, stageSize, stageSize, 20);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = '#ede0d1';
  ctx.stroke();

  // QR image
  const qrSize = 204;
  const qrX = (width - qrSize) / 2;
  const qrY = stageY + (stageSize - qrSize) / 2;
  ctx.drawImage(img, qrX, qrY, qrSize, qrSize);

  // Center PingPong emblem
  const badgeSize = 36;
  const badgeX = (width - badgeSize) / 2;
  const badgeY = stageY + (stageSize - badgeSize) / 2;
  drawRoundedRect(
    ctx,
    badgeX - 3,
    badgeY - 3,
    badgeSize + 6,
    badgeSize + 6,
    11,
  );
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  drawRoundedRect(ctx, badgeX, badgeY, badgeSize, badgeSize, 9);
  ctx.fillStyle = '#b75020';
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 19px system-ui, -apple-system, Segoe UI, sans-serif';
  ctx.fillText('P', width / 2, badgeY + badgeSize / 2 + 1);

  // Footer caption
  ctx.fillStyle = '#786352';
  ctx.font = '500 12.5px system-ui, -apple-system, Segoe UI, sans-serif';
  ctx.fillText(
    'Quét mã QR để tham gia nhóm trên PingPong',
    width / 2,
    stageY + stageSize + 32,
  );

  return new Promise<Blob | null>((resolve) =>
    canvas.toBlob((blob) => resolve(blob), 'image/png'),
  );
}

export function GroupQrCard({
  conversationId,
  groupName,
  memberCount,
  canReset,
  onNotice,
  onError,
}: {
  conversationId: string;
  groupName: string;
  memberCount: number;
  canReset: boolean;
  onNotice: (text: string) => void;
  onError: (err: unknown) => void;
}) {
  const [qr, setQr] = useState<GroupQrData | undefined>(() =>
    qrCache.get(conversationId),
  );
  const [loading, setLoading] = useState(!qrCache.has(conversationId));
  const [working, setWorking] = useState(false);
  const [copied, setCopied] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  const loadQr = useCallback(
    async (force = false) => {
      if (!force) {
        const cached = qrCache.get(conversationId);
        if (cached) {
          setQr(cached);
          setLoading(false);
          return;
        }
      }
      setLoading(true);
      try {
        const result = await api.authenticated<{ image: string }>(
          `/conversations/${conversationId}/invite`,
          {},
        );
        const next = { image: result.image };
        qrCache.set(conversationId, next);
        setQr(next);
      } catch (err) {
        onError(err);
      } finally {
        setLoading(false);
      }
    },
    [conversationId, onError],
  );

  useEffect(() => {
    setConfirmReset(false);
    setCopied(false);
    void loadQr(false);
  }, [loadQr]);

  async function handleDownload() {
    if (!qr || working) return;
    setWorking(true);
    try {
      const blob = await renderZaloStyleQrBlob(
        qr.image,
        groupName,
        memberCount,
      ).catch(() => null);
      const href = blob ? URL.createObjectURL(blob) : qr.image;
      const anchor = document.createElement('a');
      anchor.href = href;
      anchor.download = 'ma-qr-nhom.png';
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      if (blob) window.setTimeout(() => URL.revokeObjectURL(href), 2000);
      onNotice('Đã tải thẻ mã QR nhóm.');
    } finally {
      setWorking(false);
    }
  }

  async function handleCopyImage() {
    if (!qr || working) return;
    setWorking(true);
    try {
      const blob = await renderZaloStyleQrBlob(
        qr.image,
        groupName,
        memberCount,
      );
      if (
        blob &&
        typeof ClipboardItem !== 'undefined' &&
        navigator.clipboard?.write
      ) {
        await navigator.clipboard.write([
          new ClipboardItem({ 'image/png': blob }),
        ]);
        setCopied(true);
        onNotice('Đã sao chép ảnh mã QR — bạn có thể dán ngay vào đoạn chat.');
        window.setTimeout(() => setCopied(false), 2200);
      } else {
        await handleDownload();
      }
    } catch {
      await handleDownload();
    } finally {
      setWorking(false);
    }
  }

  async function handleRotateQr() {
    if (working) return;
    setWorking(true);
    try {
      await api.authenticated(
        `/conversations/${conversationId}/invite`,
        undefined,
        'DELETE',
      );
      qrCache.delete(conversationId);
      const fresh = await api.authenticated<{ image: string }>(
        `/conversations/${conversationId}/invite`,
        {},
      );
      const next = { image: fresh.image };
      qrCache.set(conversationId, next);
      setQr(next);
      setConfirmReset(false);
      onNotice('Đã đổi mã QR nhóm mới. Mã QR cũ không còn hiệu lực.');
    } catch (err) {
      onError(err);
    } finally {
      setWorking(false);
    }
  }

  const groupInitial = Array.from(groupName.trim())[0]?.toUpperCase() ?? 'N';

  return (
    <div className="group-qr-section">
      <div className="group-qr-card">
        <div className="group-qr-card-header">
          <span className="group-qr-avatar" aria-hidden="true">
            {groupInitial}
          </span>
          <strong className="group-qr-title" title={groupName}>
            {groupName}
          </strong>
          <span className="group-qr-subtitle">
            Nhóm PingPong · {memberCount} thành viên
          </span>
        </div>

        <div className="group-qr-stage">
          <span className="group-qr-corner is-tl" aria-hidden="true" />
          <span className="group-qr-corner is-tr" aria-hidden="true" />
          <span className="group-qr-corner is-bl" aria-hidden="true" />
          <span className="group-qr-corner is-br" aria-hidden="true" />
          {loading ? (
            <div className="group-qr-skeleton" role="status">
              <QrCode size={28} aria-hidden="true" />
              <span>Đang tạo mã QR…</span>
            </div>
          ) : qr ? (
            <div className="group-qr-image-wrap">
              <img
                src={qr.image}
                width={200}
                height={200}
                alt={`Mã QR tham gia nhóm ${groupName}`}
              />
              <span className="group-qr-brand-badge" aria-hidden="true">
                P
              </span>
            </div>
          ) : (
            <button
              type="button"
              className="secondary group-qr-retry"
              onClick={() => void loadQr(true)}
            >
              Tải lại mã QR
            </button>
          )}
        </div>

        <p className="group-qr-caption">
          Quét mã QR để tham gia nhóm trên PingPong
        </p>
      </div>

      {qr && !loading && (
        <div className="group-qr-actions">
          <button
            type="button"
            className="group-qr-action-btn is-primary"
            disabled={working}
            onClick={() => void handleDownload()}
          >
            <Download size={15} aria-hidden="true" />
            <span>Tải mã QR</span>
          </button>
          <button
            type="button"
            className="group-qr-action-btn"
            disabled={working}
            onClick={() => void handleCopyImage()}
          >
            {copied ? (
              <Check size={15} aria-hidden="true" />
            ) : (
              <Copy size={15} aria-hidden="true" />
            )}
            <span>{copied ? 'Đã sao chép' : 'Sao chép QR'}</span>
          </button>
          {canReset && (
            <button
              type="button"
              className="group-qr-action-btn is-subtle"
              disabled={working}
              aria-expanded={confirmReset}
              onClick={() => setConfirmReset((prev) => !prev)}
              title="Tạo mã QR mới và vô hiệu hóa mã QR cũ"
            >
              <RefreshCw size={14} aria-hidden="true" />
              <span>Đổi mã QR</span>
            </button>
          )}
        </div>
      )}

      {confirmReset && (
        <div className="group-qr-reset-confirm" role="alert">
          <p>
            Đổi sang mã QR mới? Ảnh mã QR cũ đã gửi trước đó sẽ không còn dùng
            để vào nhóm được nữa.
          </p>
          <div className="group-qr-reset-buttons">
            <button
              type="button"
              className="danger"
              disabled={working}
              onClick={() => void handleRotateQr()}
            >
              {working ? 'Đang đổi…' : 'Xác nhận đổi mã'}
            </button>
            <button
              type="button"
              className="secondary"
              disabled={working}
              onClick={() => setConfirmReset(false)}
            >
              Hủy
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

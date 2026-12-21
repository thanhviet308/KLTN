import { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUpRight,
  BookOpen,
  Download,
  History,
  QrCode,
  Share,
  Smartphone,
  SquarePlus,
  X,
} from 'lucide-react';
import { PingPongLogo } from '../../components/PingPongLogo';
import { DESKTOP_DOWNLOAD_URL } from '../../lib/api';
import {
  detectPlatform,
  formatDate,
  formatSize,
  loadAndroid,
  loadWindows,
  portableUrl,
  releasesPage,
  type Build,
} from './releases';
import './download.css';

const platform = detectPlatform(navigator.userAgent, navigator.maxTouchPoints);
const mobile = platform === 'android' || platform === 'ios';

function useRelease<T>(load: (signal: AbortSignal) => Promise<T>) {
  const [data, setData] = useState<T | null>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 10000);
    let active = true;
    load(controller.signal)
      .then((value) => {
        if (active) setData(value);
      })
      .catch(() => {
        if (active) setData(null);
      })
      .finally(() => clearTimeout(timer));
    return () => {
      active = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [attempt, load]);
  return {
    data,
    retry: () => {
      setData(undefined);
      setAttempt((n) => n + 1);
    },
  };
}

function PlatformIcon({ name }: { name: 'windows' | 'android' | 'ios' }) {
  return (
    <span className={`dl-os dl-${name}`} aria-hidden="true">
      {name === 'windows' ? (
        <svg viewBox="0 0 24 24" fill="currentColor">
          <path d="M1 1h10.3v10.3H1zm11.7 0H23v10.3H12.7zM1 12.7h10.3V23H1zm11.7 0H23V23H12.7z" />
        </svg>
      ) : name === 'android' ? (
        <svg viewBox="0 0 32 32" fill="currentColor">
          <path d="M1 24a15 15 0 0 1 30 0Z" />
          <path
            d="m6.4 5.5 4 7m15.2-7-4 7"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          <circle cx="9.4" cy="18" r="1.5" fill="white" />
          <circle cx="22.6" cy="18" r="1.5" fill="white" />
        </svg>
      ) : (
        <Smartphone strokeWidth={2} />
      )}
    </span>
  );
}

function Version({ build }: { build: Build | undefined | null }) {
  return (
    <div className="dl-meta">
      {build
        ? [build.version && `v${build.version}`, formatDate(build.date)]
            .filter(Boolean)
            .join(' · ')
        : build === null
          ? 'Chưa lấy được thông tin phiên bản'
          : 'Đang lấy thông tin phiên bản…'}
    </div>
  );
}

function SafariSteps() {
  return (
    <ol className="dl-safari">
      <li>
        <Share aria-hidden="true" />
        <span>
          Mở trang này bằng <strong>Safari</strong> rồi chạm{' '}
          <strong>Chia sẻ</strong>. Nếu chỉ thấy nút <strong>…</strong>, chạm
          vào đó trước.
        </span>
      </li>
      <li>
        <SquarePlus aria-hidden="true" />
        <span>
          Cuộn xuống và chọn <strong>Thêm vào Màn hình chính</strong>.
        </span>
      </li>
      <li>
        <Smartphone aria-hidden="true" />
        <span>
          Bật <strong>Mở dưới dạng ứng dụng web</strong> nếu có, rồi chạm{' '}
          <strong>Thêm</strong>.
        </span>
      </li>
    </ol>
  );
}

function AndroidSteps() {
  return (
    <ol>
      <li>
        Chọn <strong>Tải APK</strong> rồi mở tệp PingPong trong mục Tệp đã tải
        xuống.
      </li>
      <li>
        Nếu Android hỏi quyền, mở <strong>Cài đặt</strong> và cho phép trình
        duyệt hoặc ứng dụng quản lý tệp cài ứng dụng từ nguồn này.
      </li>
      <li>
        Quay lại tệp APK và chọn <strong>Cài đặt</strong>. Bạn có thể tắt quyền
        vừa cấp sau khi cài xong.
      </li>
    </ol>
  );
}

const guideLabels = {
  windows: 'Windows',
  android: 'Android',
  ios: 'iPhone và iPad',
};

function InstallGuide() {
  const [selected, setSelected] = useState<keyof typeof guideLabels>(
    platform === 'web' ? 'android' : platform,
  );
  return (
    <>
      <div className="dl-guide-options" role="group" aria-label="Chọn thiết bị">
        {(['windows', 'android', 'ios'] as const).map((name) => (
          <button
            key={name}
            type="button"
            aria-pressed={selected === name}
            onClick={() => setSelected(name)}
          >
            {guideLabels[name]}
          </button>
        ))}
      </div>
      {selected === 'android' ? (
        <AndroidSteps />
      ) : selected === 'ios' ? (
        <SafariSteps />
      ) : (
        <p>
          Trên Windows 64-bit, mở <strong>PingPong-Setup.exe</strong> rồi làm
          theo hướng dẫn. Nếu muốn chạy ngay, tải và mở{' '}
          <strong>PingPong-Portable.exe</strong> mà không cần cài đặt.
        </p>
      )}
    </>
  );
}

const headings = {
  android: 'Cài APK trên Android',
  ios: 'Cài qua Safari',
  qr: 'Tải trên điện thoại Android',
  guide: 'Hướng dẫn cài đặt',
  history: 'Lịch sử cập nhật',
};
type Panel = keyof typeof headings;
const deviceGuide = mobile ? platform : 'guide';

export default function DownloadPage() {
  const android = useRelease(loadAndroid);
  const windows = useRelease(loadWindows);
  const apk = android.data?.builds[0];
  const setup = windows.data;
  const dialog = useRef<HTMLDialogElement>(null);
  const [panel, setPanel] = useState<Panel>('guide');
  function open(next: Panel) {
    setPanel(next);
    dialog.current?.showModal();
  }
  const history: Build[] = [
    ...(android.data?.builds ?? []),
    ...(setup ? [setup] : []),
  ].sort((a, b) => Date.parse(b.date) - Date.parse(a.date));
  useEffect(() => {
    document.title = 'Tải PingPong cho Windows, Android, iPhone và iPad';
    function followPlatformLink() {
      if (location.hash === '#ios') open('ios');
      if (location.hash === '#android')
        document.getElementById('android')?.scrollIntoView();
    }
    followPlatformLink();
    window.addEventListener('hashchange', followPlatformLink);
    return () => window.removeEventListener('hashchange', followPlatformLink);
  }, []);
  const primary =
    platform === 'windows'
      ? { href: DESKTOP_DOWNLOAD_URL, label: 'Tải cho Windows', icon: Download }
      : platform === 'android' && android.data
        ? {
            href: android.data.url,
            label: 'Tải APK cho Android',
            icon: Download,
          }
        : {
            href: '#platforms',
            label: 'Chọn bản tải xuống',
            icon: ArrowDown,
          };
  const ActionIcon = primary.icon;

  return (
    <div className="downloads">
      <header className="dl-head dl-wrap">
        <a className="dl-brand" href="/" aria-label="Trang chủ PingPong">
          <PingPongLogo size={40} />
          <span>
            Ping<span>Pong</span>
          </span>
        </a>
        <nav aria-label="Tải ứng dụng">
          <button className="dl-link" onClick={() => open(deviceGuide)}>
            Hướng dẫn cài đặt
          </button>
          <button className="dl-link" onClick={() => open('history')}>
            Lịch sử cập nhật
          </button>
          <a className="dl-web" href="/">
            Mở bản web <ArrowUpRight size={17} />
          </a>
        </nav>
      </header>
      <main className="dl-wrap">
        <section className="dl-hero">
          <div>
            <h1>
              Trò chuyện mọi lúc,
              <br />
              <span>
                mọi nơi.
                <svg viewBox="0 0 220 16" aria-hidden="true">
                  <path
                    d="M4 13Q97 -4 216 10"
                    fill="none"
                    stroke="currentColor"
                    strokeLinecap="round"
                    strokeWidth="6"
                  />
                </svg>
              </span>
            </h1>
            <p>
              Nhắn tin, gọi video và chia sẻ tệp với PingPong trên điện thoại và
              máy tính.
            </p>
            <div className="dl-actions">
              {platform === 'ios' ? (
                <button className="dl-primary" onClick={() => open('ios')}>
                  <SquarePlus size={20} /> Thêm vào Màn hình chính
                </button>
              ) : (
                <a className="dl-primary" href={primary.href}>
                  <ActionIcon size={20} />
                  {primary.label}
                </a>
              )}
              {!mobile && (
                <button className="dl-qr" onClick={() => open('qr')}>
                  <QrCode size={20} />
                  Quét mã QR
                </button>
              )}
            </div>
          </div>
          <img
            className="dl-devices"
            src="/images/download-devices.svg"
            width={600}
            height={410}
            alt=""
          />
        </section>

        <section id="platforms" aria-labelledby="dl-title">
          <h2 id="dl-title">Tải PingPong cho thiết bị của bạn</h2>
          <div className="dl-grid">
            <article className="dl-card" data-current={platform === 'windows'}>
              <div className="dl-card-head">
                <PlatformIcon name="windows" />
                <div>
                  <h3>
                    Windows <small>64-bit</small>
                  </h3>
                  <Version build={setup} />
                </div>
              </div>
              <a className="dl-file" href={DESKTOP_DOWNLOAD_URL}>
                <Download size={17} /> Bản cài đặt
                {setup && <small>{formatSize(setup.size)}</small>}
              </a>
              <a className="dl-link" href={portableUrl}>
                Bản Portable{setup && ` · ${formatSize(setup.portableSize)}`}
              </a>
            </article>
            <article
              className="dl-card"
              id="android"
              data-current={platform === 'android'}
            >
              <div className="dl-card-head">
                <PlatformIcon name="android" />
                <div>
                  <h3>Android</h3>
                  <Version build={android.data === null ? null : apk} />
                </div>
              </div>
              {apk && android.data ? (
                <a className="dl-file" href={android.data.url}>
                  <Download size={17} /> Tải APK
                  <small>{formatSize(apk.size)}</small>
                </a>
              ) : android.data === null ? (
                <a
                  className="dl-file"
                  href={`${releasesPage}/tag/android-latest`}
                >
                  Xem trên GitHub <ArrowUpRight size={16} />
                </a>
              ) : (
                <span className="dl-file" role="status">
                  Đang tìm bản APK…
                </span>
              )}
              <button className="dl-link" onClick={() => open('android')}>
                Hướng dẫn cài APK
              </button>
            </article>
            <article className="dl-card" data-current={platform === 'ios'}>
              <div className="dl-card-head">
                <PlatformIcon name="ios" />
                <div>
                  <h3>iPhone và iPad</h3>
                  <div className="dl-meta">Ứng dụng web qua Safari</div>
                </div>
              </div>
              <button className="dl-file" onClick={() => open('ios')}>
                {mobile ? <SquarePlus size={17} /> : <QrCode size={17} />}
                {mobile
                  ? 'Hướng dẫn cài trên Safari'
                  : 'Quét mã cài trên Safari'}
              </button>
              <a className="dl-link" href="/">
                Dùng bản web <ArrowUpRight size={15} />
              </a>
            </article>
          </div>
          {(setup === null || android.data === null) && (
            <div className="dl-retry" role="status">
              Không tải được một số thông tin từ GitHub.
              <button
                className="dl-link"
                onClick={() => {
                  if (setup === null) windows.retry();
                  if (android.data === null) android.retry();
                }}
              >
                Thử lại
              </button>
            </div>
          )}
        </section>
      </main>
      <footer className="dl-wrap dl-footer">
        <button className="dl-link" onClick={() => open(deviceGuide)}>
          <BookOpen size={17} /> Hướng dẫn cài đặt
        </button>
        <button className="dl-link" onClick={() => open('history')}>
          <History size={17} /> Lịch sử cập nhật
        </button>
      </footer>
      <dialog ref={dialog} aria-labelledby="dl-panel" className="dl-dialog">
        <div className="dl-dialog-head">
          <h2 id="dl-panel">{headings[panel]}</h2>
          <button
            className="dl-link"
            aria-label="Đóng"
            onClick={() => dialog.current?.close()}
          >
            <X size={22} />
          </button>
        </div>
        {panel === 'guide' ? (
          <InstallGuide />
        ) : panel === 'android' ? (
          <AndroidSteps />
        ) : panel === 'ios' ? (
          <>
            {platform !== 'ios' && (
              <div className="dl-code">
                <p>Quét mã bằng camera iPhone hoặc iPad để mở hướng dẫn.</p>
                <img
                  src="/download-ios.svg"
                  width={184}
                  height={184}
                  alt="Mã QR mở hướng dẫn cài PingPong trên Safari"
                />
              </div>
            )}
            <SafariSteps />
            <div className="dl-installed">
              <img src="/apple-touch-icon.png" alt="" width={48} height={48} />
              <span>
                Chạm biểu tượng <strong>PingPong</strong> trên Màn hình chính để
                mở ứng dụng.
              </span>
            </div>
          </>
        ) : panel === 'qr' ? (
          <div className="dl-code">
            <img
              src="/download-android.svg"
              width={246}
              height={246}
              alt="Mã QR mở trang tải PingPong trên Android"
            />
            <p>
              Quét mã bằng camera điện thoại, sau đó chọn{' '}
              <strong>Tải APK</strong> trên trang vừa mở.
            </p>
          </div>
        ) : (
          <>
            {history.length > 0 && (
              <ul className="dl-history">
                {history.map((build) => (
                  <li key={build.platform + build.date + build.version}>
                    <strong>
                      {build.platform} {build.version}
                    </strong>
                    <span>
                      {formatDate(build.date)} · {formatSize(build.size)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {(setup === undefined || android.data === undefined) && (
              <p>Đang tải lịch sử…</p>
            )}
            <a
              className="dl-link"
              href={releasesPage}
              rel="noreferrer"
              target="_blank"
            >
              Xem các bản phát hành trên GitHub <ArrowUpRight size={16} />
            </a>
          </>
        )}
      </dialog>
    </div>
  );
}

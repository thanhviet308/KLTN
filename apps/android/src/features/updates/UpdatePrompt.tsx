import React, { useEffect, useRef, useState } from 'react';
import {
  AppState,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import BlobUtil from 'react-native-blob-util';
import {
  parseAndroidRelease,
  type AndroidRelease,
} from '@chat/contracts/android-release';
import { checkRelease, downloadUpdate, updater } from './android-update';

export function UpdatePrompt() {
  const [release, setRelease] = useState<AndroidRelease | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [hint, setHint] = useState('');
  const [ready, setReady] = useState(false);
  const dismissed = useRef(0);
  const busy = useRef(false);

  useEffect(() => {
    if (!updater) return;
    const installed = updater.versionCode;
    const fs = BlobUtil.fs;
    const cache = `${fs.dirs.DocumentDir}/required-update.json`;
    let active = true;
    let nextCheck = 0;
    async function check() {
      if (!active || busy.current || Date.now() < nextCheck) return;
      nextCheck = Date.now() + 60000;
      const latest = await checkRelease();
      if (!active || !latest || busy.current) return;
      nextCheck = Date.now() + 3600000;
      if (installed < latest.minVersionCode) {
        void fs
          .writeFile(cache, JSON.stringify(latest), 'utf8')
          .catch(() => {});
      } else {
        void fs.unlink(cache).catch(() => {});
      }
      if (latest.versionCode <= installed) {
        void fs
          .unlink(`${fs.dirs.CacheDir}/pingpong-update.apk`)
          .catch(() => {});
        setRelease(null);
      } else if (
        latest.versionCode > dismissed.current ||
        installed < latest.minVersionCode
      ) {
        setRelease(latest);
      }
    }
    // A previously required update remains required if the next check is offline.
    void fs
      .readFile(cache, 'utf8')
      .then(data => {
        const saved = parseAndroidRelease(JSON.parse(data));
        if (active && saved && installed < saved.minVersionCode)
          setRelease(saved);
      })
      .catch(() => {})
      .finally(check);
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') void check();
    });
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  useEffect(() => {
    setReady(false);
    setHint('');
  }, [release?.versionCode]);

  if (!updater || !release) return null;
  const required = updater.versionCode < release.minVersionCode;
  const dismiss = () => {
    if (required || busy.current) return;
    dismissed.current = release.versionCode;
    setRelease(null);
  };

  const install = async () => {
    if (!updater || busy.current) return;
    busy.current = true;
    setHint('');
    setProgress(0);
    try {
      await downloadUpdate(release, setProgress);
      setReady(true);
      setProgress(100);
      const result = await updater.install(release.versionCode);
      setHint(
        result === 'permission'
          ? 'Cho phép PingPong cài ứng dụng từ nguồn này, rồi quay lại và chọn Cài đặt.'
          : 'Xác nhận cập nhật trong cửa sổ Android. Nếu đã hủy, bạn có thể chọn Cài đặt lại.',
      );
    } catch {
      setHint(
        'Không thể tải hoặc mở bản cập nhật. Kiểm tra kết nối và dung lượng trống rồi thử lại.',
      );
    } finally {
      busy.current = false;
      setProgress(null);
    }
  };

  return (
    <Modal transparent visible animationType="fade" onRequestClose={dismiss}>
      <View style={s.overlay}>
        <View style={s.card}>
          <Text style={s.title} accessibilityRole="header">
            {required
              ? 'Cần cập nhật PingPong'
              : 'Đã có phiên bản PingPong mới'}
          </Text>
          <Text style={s.version}>
            {updater.versionName} → {release.versionName} ·{' '}
            {(release.size / 1048576).toFixed(1)} MB
          </Text>
          <ScrollView style={s.details}>
            {required && (
              <Text style={s.body}>
                Hãy cập nhật để tiếp tục sử dụng PingPong.
              </Text>
            )}
            {!!release.notes && <Text style={s.body}>{release.notes}</Text>}
            {!!hint && (
              <Text accessibilityLiveRegion="polite" style={s.body}>
                {hint}
              </Text>
            )}
          </ScrollView>
          <Pressable
            accessibilityRole="button"
            style={s.primary}
            disabled={progress !== null}
            onPress={install}
          >
            <Text style={s.label}>
              {progress !== null
                ? progress === 100
                  ? 'Đang kiểm tra…'
                  : `Đang tải ${progress}%`
                : ready
                  ? 'Cài đặt'
                  : 'Cập nhật ngay'}
            </Text>
          </Pressable>
          {!required && progress === null && (
            <Pressable
              accessibilityRole="button"
              style={s.later}
              onPress={dismiss}
            >
              <Text style={s.version}>Để sau</Text>
            </Pressable>
          )}
        </View>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
    backgroundColor: 'rgba(40,21,29,0.52)',
  },
  card: {
    width: '100%',
    maxWidth: 400,
    maxHeight: '90%',
    padding: 22,
    borderRadius: 24,
    backgroundColor: '#fff9f5',
    gap: 10,
  },
  title: { color: '#54113f', fontWeight: '800', fontSize: 22 },
  version: { color: '#784461', fontWeight: '600', fontSize: 14 },
  details: { flexShrink: 1 },
  body: { color: '#503b40', lineHeight: 21, marginBottom: 8 },
  primary: {
    minHeight: 48,
    backgroundColor: '#ac383a',
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: { color: '#fff', fontSize: 16, fontWeight: '700' },
  later: { minHeight: 44, alignItems: 'center', justifyContent: 'center' },
});

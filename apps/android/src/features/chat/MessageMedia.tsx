import React, { useEffect, useRef } from 'react';
import {
  ActivityIndicator,
  Image,
  Linking,
  Pressable,
  Text,
  View,
} from 'react-native';
import * as api from '../../api';
import { UiGlyph } from '../../components/Icons';
import { styles } from '../../styles';

function localFileUri(path: string) {
  return path.startsWith('file://') ? path : `file://${path}`;
}

export function MessageMedia({
  message,
  localPath,
  loading,
  playing,
  mine,
  transcribing = false,
  transcribed = false,
  callSummarizing = false,
  callSummarized = false,
  onLoad,
  onOpen,
  onPlay,
  onTranscribe,
  onSummarizeCall,
}: {
  message: api.Message;
  localPath?: string;
  loading: boolean;
  playing: boolean;
  mine: boolean;
  transcribing?: boolean;
  transcribed?: boolean;
  callSummarizing?: boolean;
  callSummarized?: boolean;
  onLoad: () => void;
  onOpen: () => void;
  onPlay: () => void;
  onTranscribe?: () => void;
  onSummarizeCall?: () => void;
}) {
  const attempted = useRef(false);
  useEffect(() => {
    if (
      message.type === 'image' &&
      !message.deletedAt &&
      !localPath &&
      !loading &&
      !attempted.current
    ) {
      attempted.current = true;
      onLoad();
    }
  }, [loading, localPath, message.deletedAt, message.type, onLoad]);

  if (message.deletedAt || message.type === 'text') return null;
  if (message.type === 'call') {
    const seconds = message.content?.durationSeconds ?? 0;
    const status = message.content?.callStatus;
    const isVideo = message.content?.callType === 'video';
    const isMissed = status === 'missed' || status === 'rejected';
    const label =
      status === 'missed'
        ? 'Cuộc gọi nhỡ'
        : status === 'rejected'
          ? 'Cuộc gọi bị từ chối'
          : status === 'cancelled'
            ? 'Cuộc gọi đã hủy'
            : 'Cuộc gọi đã kết thúc';
    const canSummarize =
      status === 'ended' &&
      !!message.content?.summaryAvailable &&
      !!onSummarizeCall &&
      !callSummarized;
    return (
      <View style={styles.callMediaWrap}>
        <View style={styles.callMediaRow}>
          <View
            style={[
              styles.callIconBadge,
              mine && styles.callIconBadgeMine,
              !mine && isMissed && styles.callIconBadgeMissed,
            ]}
          >
            <UiGlyph
              color={mine ? '#fff7ef' : isMissed ? '#b91c1c' : '#b75020'}
              name={isVideo ? 'video' : 'phone'}
              size={16}
            />
          </View>
          <View style={styles.mediaCardText}>
            <Text style={[styles.mediaTitle, mine && styles.messageTextMine]}>
              {label}
            </Text>
            <Text
              style={[styles.mediaCaption, mine && styles.mediaCaptionMine]}
            >
              {isVideo ? 'Video' : 'Thoại'}
              {seconds > 0
                ? ` · ${Math.floor(seconds / 60)}:${(seconds % 60).toString().padStart(2, '0')}`
                : ''}
            </Text>
          </View>
        </View>
        {canSummarize && (
          <Pressable
            accessibilityRole="button"
            disabled={callSummarizing}
            onPress={onSummarizeCall}
            style={({ pressed }) => [
              styles.callSummaryButton,
              mine && styles.callSummaryButtonMine,
              pressed && styles.pressed,
            ]}
          >
            <Text
              numberOfLines={1}
              style={[
                styles.callSummaryButtonText,
                mine && styles.callSummaryButtonTextMine,
              ]}
            >
              {callSummarizing ? 'Đang tóm tắt…' : '✨ Tóm tắt AI'}
            </Text>
          </Pressable>
        )}
      </View>
    );
  }
  if (message.type === 'location') {
    const latitude = message.content?.latitude;
    const longitude = message.content?.longitude;
    if (latitude === undefined || longitude === undefined) return null;
    return (
      <Pressable
        accessibilityRole="link"
        onPress={() =>
          void Linking.openURL(
            `https://www.google.com/maps/search/?api=1&query=${latitude},${longitude}`,
          )
        }
        style={[styles.mediaCard, mine && styles.mediaCardMine]}
      >
        <Text style={[styles.mediaIcon, mine && styles.mediaIconMine]}>⌖</Text>
        <View style={styles.mediaCardText}>
          <Text style={[styles.mediaTitle, mine && styles.messageTextMine]}>
            Vị trí được chia sẻ
          </Text>
          <Text style={[styles.mediaCaption, mine && styles.mediaCaptionMine]}>
            {latitude.toFixed(5)}, {longitude.toFixed(5)} · Mở bản đồ
          </Text>
        </View>
      </Pressable>
    );
  }
  if (message.type === 'image') {
    return localPath ? (
      <Pressable onPress={onOpen}>
        <Image
          accessibilityLabel={message.content?.fileName ?? 'Ảnh được gửi'}
          source={{ uri: localFileUri(localPath) }}
          style={styles.chatImage}
        />
      </Pressable>
    ) : (
      <Pressable
        disabled={loading}
        onPress={onLoad}
        style={[styles.chatImagePlaceholder, styles.mediaLoading]}
      >
        {loading ? (
          <ActivityIndicator color={mine ? 'white' : '#b75020'} />
        ) : null}
        <Text style={[styles.mediaTitle, mine && styles.messageTextMine]}>
          {loading ? 'Đang tải ảnh…' : 'Chạm để tải ảnh'}
        </Text>
      </Pressable>
    );
  }
  if (message.type === 'voice') {
    const seconds = message.content?.durationSeconds ?? 0;
    const durationLabel =
      seconds > 0
        ? `${Math.floor(seconds / 60)}:${(seconds % 60).toString().padStart(2, '0')} · `
        : '';
    return (
      <View style={styles.voiceMediaWrap}>
        <Pressable
          disabled={loading}
          onPress={localPath ? onPlay : onLoad}
          style={[styles.voicePlayRow, mine && styles.mediaCardMine]}
        >
          {loading ? (
            <ActivityIndicator color={mine ? 'white' : '#b75020'} />
          ) : (
            <Text style={[styles.mediaIcon, mine && styles.mediaIconMine]}>
              {playing ? '■' : '▶'}
            </Text>
          )}
          <View style={styles.mediaCardText}>
            <Text
              numberOfLines={1}
              style={[styles.mediaTitle, mine && styles.messageTextMine]}
            >
              {playing ? 'Đang phát' : 'Tin thoại'}
            </Text>
            <Text
              numberOfLines={1}
              style={[styles.mediaCaption, mine && styles.mediaCaptionMine]}
            >
              {durationLabel}
              {localPath ? 'Chạm để phát' : 'Chạm để tải'}
            </Text>
          </View>
        </Pressable>
        {onTranscribe && !transcribed && (
          <Pressable
            accessibilityRole="button"
            disabled={transcribing}
            onPress={onTranscribe}
            style={({ pressed }) => [
              styles.voiceTranscribePill,
              mine && styles.voiceTranscribePillMine,
              pressed && styles.pressed,
            ]}
          >
            <Text
              style={[
                styles.voiceTranscribePillText,
                mine && styles.voiceTranscribePillTextMine,
              ]}
            >
              {transcribing ? 'Đang chép…' : '✨ Chép lời'}
            </Text>
          </Pressable>
        )}
      </View>
    );
  }
  return (
    <Pressable
      disabled={loading}
      onPress={localPath ? onOpen : onLoad}
      style={[styles.mediaCard, mine && styles.mediaCardMine]}
    >
      {loading ? (
        <ActivityIndicator color={mine ? 'white' : '#b75020'} />
      ) : (
        <Text style={[styles.mediaIcon, mine && styles.mediaIconMine]}>↓</Text>
      )}
      <View style={styles.mediaCardText}>
        <Text
          numberOfLines={2}
          style={[styles.mediaTitle, mine && styles.messageTextMine]}
        >
          {message.content?.fileName ?? 'Tệp đính kèm'}
        </Text>
        <Text style={[styles.mediaCaption, mine && styles.mediaCaptionMine]}>
          {localPath ? 'Chạm để mở' : 'Chạm để tải'}
        </Text>
      </View>
    </Pressable>
  );
}

import React from 'react';
import { ActivityIndicator, Image, Pressable, Text, View } from 'react-native';
import * as api from '../api';
import type { Peer } from '../presence';
import { initials } from '../utils';
import { styles } from '../styles';
import { BRAND_LOGO_URI } from './icon-assets';

export function Centered({ label }: { label: string }) {
  return (
    <View style={styles.centered}>
      <ActivityIndicator color="#b75020" />
      <Text style={styles.muted}>{label}</Text>
    </View>
  );
}

export function Brand({ inverse = false }: { inverse?: boolean }) {
  return (
    <View style={styles.brand}>
      <View style={[styles.brandIcon, inverse && styles.brandIconInverse]}>
        <Text
          style={[styles.brandIconText, inverse && styles.brandIconTextInverse]}
        >
          P
        </Text>
      </View>
      <Image
        source={{ uri: BRAND_LOGO_URI }}
        resizeMode="contain"
        style={styles.brandLogoImage}
      />
      <Text style={[styles.brandName, inverse && styles.brandNameInverse]}>
        PingPong<Text style={styles.brandPeriod}>.</Text>
      </Text>
    </View>
  );
}

export function InlineNotice({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <View accessibilityLiveRegion="polite" style={styles.notice}>
      <View style={styles.noticeIcon}>
        <Text style={styles.noticeIconText}>!</Text>
      </View>
      <Text style={styles.noticeText}>{message}</Text>
      {!!onRetry && (
        <Pressable
          accessibilityRole="button"
          onPress={onRetry}
          style={({ pressed }) => [
            styles.noticeAction,
            pressed && styles.pressed,
          ]}
        >
          <Text style={styles.noticeActionText}>Thử lại</Text>
        </Pressable>
      )}
    </View>
  );
}

export function BusinessBadge({ compact = false }: { compact?: boolean }) {
  return (
    <View
      accessibilityLabel="Tài khoản Business"
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: compact ? 6 : 8,
        paddingVertical: compact ? 1 : 2,
        borderRadius: 999,
        backgroundColor: '#f6dfaf',
        borderWidth: 1,
        borderColor: '#d99b46',
      }}
    >
      <Text
        style={{
          fontSize: compact ? 10 : 11,
          fontWeight: '700',
          color: '#6b350b',
        }}
      >
        ♛ Business
      </Text>
    </View>
  );
}

export function Avatar({
  peer,
  size = 44,
  circular = true,
}: {
  peer: Peer;
  size?: number;
  circular?: boolean;
}) {
  const source = api.avatarUrl(peer.avatarUrl);
  const radius = circular ? Math.round(size / 2) : Math.round(size * 0.34);
  const isPro = Boolean(peer.isBusiness || peer.businessTier === 'pro');
  const crownSize = size >= 56 ? 22 : size <= 30 ? 13 : 16;
  const crownFont = size >= 56 ? 11 : size <= 30 ? 7 : 8.5;
  return (
    <View
      accessibilityLabel={`Ảnh đại diện của ${peer.displayName}`}
      accessibilityRole="image"
      style={{ width: size, height: size, position: 'relative' }}
    >
      <View
        style={[
          styles.dynamicAvatar,
          {
            width: size,
            height: size,
            borderRadius: radius,
            overflow: 'hidden',
          },
          isPro && {
            borderWidth: size >= 40 ? 2.5 : 2,
            borderColor: '#d9822b',
          },
        ]}
      >
        {source ? (
          <Image
            source={{ uri: source }}
            style={{
              width: '100%',
              height: '100%',
              borderRadius: radius,
              resizeMode: 'cover',
            }}
          />
        ) : (
          <Text
            style={[
              styles.dynamicAvatarText,
              { fontSize: Math.max(10, Math.round(size * 0.34)) },
            ]}
          >
            {initials(peer.displayName)}
          </Text>
        )}
      </View>
      {isPro && (
        <View
          pointerEvents="none"
          style={{
            position: 'absolute',
            top: size >= 56 ? 0 : -3,
            right: size >= 56 ? 0 : -3,
            width: crownSize,
            height: crownSize,
            borderRadius: 999,
            backgroundColor: '#e08e2e',
            borderWidth: 1.5,
            borderColor: '#fffdf9',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Text
            style={{
              fontSize: crownFont,
              color: '#fffdf9',
              fontWeight: '900',
              lineHeight: crownFont + 2,
            }}
          >
            ♛
          </Text>
        </View>
      )}
    </View>
  );
}

export function ScreenIntro({
  eyebrow,
  title,
  caption,
}: {
  eyebrow?: string;
  title: string;
  caption?: string;
}) {
  return (
    <View style={styles.screenIntro}>
      {!!eyebrow && <Text style={styles.screenEyebrow}>{eyebrow}</Text>}
      <Text style={styles.sectionTitle}>{title}</Text>
      {!!caption && <Text style={styles.sectionCaption}>{caption}</Text>}
    </View>
  );
}

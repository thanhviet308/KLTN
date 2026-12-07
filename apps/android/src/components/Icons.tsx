import React from 'react';
import { Image, StyleSheet } from 'react-native';
import { BRAND_LOGO_URI, ICON_URIS, type IconAssetName } from './icon-assets';

/**
 * Official PingPong app brand mark (dual chat bubbles, orbit swoosh & paper plane).
 */
export function SocialBrandIcon() {
  return (
    <Image
      source={{ uri: BRAND_LOGO_URI }}
      resizeMode="contain"
      style={iconStyles.brandMark}
      accessibilityElementsHidden
    />
  );
}

function SvgPngIcon({
  name,
  color,
  size,
}: {
  name: IconAssetName;
  color: string;
  size: number;
}) {
  return (
    <Image
      source={{ uri: ICON_URIS[name] }}
      resizeMode="contain"
      style={{
        width: size,
        height: size,
        tintColor: color,
      }}
    />
  );
}

export function NavIcon({
  name,
  color,
  size = 20,
}: {
  name: 'chats' | 'people' | 'search' | 'account' | 'incoming' | 'outgoing';
  color: string;
  size?: number;
}) {
  return <SvgPngIcon name={name} color={color} size={size} />;
}

export function UiGlyph({
  name,
  color,
  size = 18,
}: {
  name:
    | 'phone'
    | 'video'
    | 'more'
    | 'plus'
    | 'mic'
    | 'send'
    | 'mail'
    | 'lock'
    | 'search'
    | 'back'
    | 'bell'
    | 'compose'
    | 'smile'
    | 'like'
    | 'pin'
    | 'chevronDown'
    | 'music'
    | 'trash'
    | 'close';
  color: string;
  size?: number;
}) {
  return <SvgPngIcon name={name} color={color} size={size} />;
}

const iconStyles = StyleSheet.create({
  brandMark: {
    width: 40,
    height: 40,
    borderRadius: 10,
  },
});

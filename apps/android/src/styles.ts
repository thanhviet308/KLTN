import { StyleSheet } from 'react-native';
import { baseStyles } from './styles/base.styles';
import { homeStyles } from './styles/home.styles';
import { chatStyles } from './styles/chat.styles';
import { overlayStyles } from './styles/overlay.styles';

export const styles = StyleSheet.create({
  ...baseStyles,
  ...homeStyles,
  ...chatStyles,
  ...overlayStyles,
});

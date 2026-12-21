/**
 * @format
 */

import { AppRegistry } from 'react-native';
import { registerGlobals } from '@livekit/react-native-webrtc';
import App from './App';
import { BubbleChat } from './src/features/chat/BubbleChat';
import { name as appName } from './app.json';

registerGlobals();
AppRegistry.registerComponent(appName, () => App);
AppRegistry.registerComponent('PingPongBubble', () => BubbleChat);

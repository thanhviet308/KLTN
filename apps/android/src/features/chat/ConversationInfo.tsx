import {
  GROUP_MEMBER_LIMIT,
  groupInfoSections,
  type GroupInfoSection,
} from '@chat/contracts';
import React, { useCallback, useContext, useEffect, useState } from 'react';
import {
  Alert,
  Image,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaInsetsContext } from 'react-native-safe-area-context';
import BlobUtil from 'react-native-blob-util';
import * as api from '../../api';
import { Avatar, InlineNotice } from '../../components/Common';
import { UiGlyph } from '../../components/Icons';
import { allPages, type Peer, type PersonRow } from '../../presence';
import { styles } from '../../styles';
import { ReportModal, type ReportTarget } from './ReportModal';

type ConversationMember = {
  id: string;
  user: Peer;
  role: 'owner' | 'admin' | 'member';
};

const THEME_OPTIONS: readonly [string, string, string, boolean?][] = [
  ['default', 'Mặc định', '#faf7f0'],
  ['ocean', 'Biển xanh', '#e7f3f8'],
  ['mint', 'Bạc hà', '#e8f5ee'],
  ['sunset', 'Hoàng hôn', '#fceee2'],
  ['rose', 'Hoa hồng', '#fbeaf0'],
  ['sand', 'Cát ấm', '#f3eadc'],
  ['amber', 'Hổ phách', '#f6e4c6', true],
  ['jade', 'Cẩm thạch', '#dcefe7', true],
  ['midnight', 'Đêm sao', '#1f2b40', true],
];

const ZERO_INSETS = { top: 0, right: 0, bottom: 0, left: 0 };

export function ConversationInfo({
  conversation,
  currentTitle,
  currentBackground = 'default',
  nicknames = {},
  members,
  user,
  onClose,
  onOpenBusiness,
  onClearHistory,
  onExpired,
  onLeave,
  onMembers,
  onTitle,
  onBackgroundChange,
  onNicknamesChange,
}: {
  conversation: api.Conversation;
  currentTitle: string;
  currentBackground?: string;
  nicknames?: Record<string, string>;
  members: ConversationMember[];
  user: api.User;
  onClose: () => void;
  onOpenBusiness?: () => void;
  onClearHistory: (clearedAfterSequence: string) => void;
  onExpired: () => void;
  onLeave: () => void;
  onMembers: (members: ConversationMember[]) => void;
  onTitle: (title: string) => void;
  onBackgroundChange?: (background: string) => void;
  onNicknamesChange?: (nicknames: Record<string, string>) => void;
}) {
  const insets = useContext(SafeAreaInsetsContext) ?? ZERO_INSETS;
  const [openSection, setOpenSection] = useState<GroupInfoSection>();
  const [qr, setQr] = useState<{ id: string; image: string }>();
  const [qrLoading, setQrLoading] = useState(false);
  const [rename, setRename] = useState(currentTitle);
  const [targetMemberId, setTargetMemberId] = useState(
    members[0]?.id ?? user.id,
  );
  const [nicknameDraft, setNicknameDraft] = useState('');
  const [friends, setFriends] = useState<Peer[]>([]);
  const [friendFilter, setFriendFilter] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [reportTarget, setReportTarget] = useState<ReportTarget>();
  const isGroup = conversation.type === 'group';
  const manager = isGroup && conversation.membership.role !== 'member';
  const owner = isGroup && conversation.membership.role === 'owner';

  const refresh = useCallback(async () => {
    try {
      const [nextMembers, friendRows, details] = await Promise.all([
        allPages<ConversationMember>(
          `/conversations/${conversation.id}/members`,
        ),
        isGroup ? allPages<PersonRow>('/friends') : Promise.resolve([]),
        api.authenticated<{ conversation: api.Conversation }>(
          `/conversations/${conversation.id}`,
        ),
      ]);
      setCapacity(details.conversation.memberLimit ?? GROUP_MEMBER_LIMIT);
      onMembers(nextMembers);
      setFriends(friendRows.map(row => row.user));
    } catch (next) {
      if (next instanceof api.ApiError && next.status === 401) onExpired();
      else setError(api.errorMessage(next));
    }
  }, [conversation.id, isGroup, onExpired, onMembers]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!isGroup || openSection !== 'invite' || qr?.id === conversation.id)
      return;
    let cancelled = false;
    setQrLoading(true);
    void api
      .authenticated<{ image: string }>(
        `/conversations/${conversation.id}/invite`,
        {},
      )
      .then(res => {
        if (!cancelled) setQr({ id: conversation.id, image: res.image });
      })
      .catch(next => {
        if (!cancelled) {
          if (next instanceof api.ApiError && next.status === 401) onExpired();
          else setError(api.errorMessage(next));
        }
      })
      .finally(() => {
        if (!cancelled) setQrLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [conversation.id, isGroup, onExpired, openSection, qr?.id]);

  const activeTargetMember =
    members.find(m => m.id === targetMemberId) ?? members[0];

  useEffect(() => {
    if (activeTargetMember) {
      setNicknameDraft(
        nicknames[activeTargetMember.id] ??
          nicknames[activeTargetMember.user.id] ??
          '',
      );
    }
  }, [activeTargetMember, nicknames]);

  async function run(
    work: () => Promise<void>,
    success: string,
    shouldRefresh = true,
  ) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await work();
      setNotice(success);
      if (shouldRefresh) await refresh();
    } catch (next) {
      if (next instanceof api.ApiError && next.status === 401) onExpired();
      else setError(api.errorMessage(next));
    } finally {
      setBusy(false);
    }
  }

  const [capacity, setCapacity] = useState(
    conversation.memberLimit ?? GROUP_MEMBER_LIMIT,
  );
  const remainingSlots = Math.max(0, capacity - members.length);
  const availableFriends = friends.filter(
    friend => !members.some(member => member.user.id === friend.id),
  );
  const filteredFriends = availableFriends.filter(friend =>
    friend.displayName
      .toLocaleLowerCase('vi')
      .includes(friendFilter.trim().toLocaleLowerCase('vi')),
  );

  const sections: Record<GroupInfoSection, () => React.ReactNode> = {
    members: () => (
      <>
        <View style={styles.infoCard}>
          {!isGroup && <Text style={styles.infoSectionTitle}>Thành viên</Text>}
          {members.map(member => {
            const self = member.user.id === user.id;
            return (
              <View key={member.id} style={styles.memberRow}>
                <Avatar peer={member.user} size={40} />
                <View style={styles.memberText}>
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 6,
                      flexWrap: 'wrap',
                    }}
                  >
                    <Text numberOfLines={1} style={styles.memberName}>
                      {member.user.displayName}
                      {self ? ' (Bạn)' : ''}
                    </Text>
                  </View>
                  <Text style={styles.memberRole}>
                    {member.role === 'owner'
                      ? 'Chủ nhóm'
                      : member.role === 'admin'
                        ? 'Quản trị viên'
                        : 'Thành viên'}
                  </Text>
                </View>
                {owner && !self && member.role !== 'owner' && (
                  <Pressable
                    disabled={busy}
                    onPress={() =>
                      Alert.alert(
                        'Quản lý thành viên',
                        member.user.displayName,
                        [
                          {
                            text:
                              member.role === 'admin'
                                ? 'Gỡ quản trị'
                                : 'Đặt làm quản trị',
                            onPress: () =>
                              void run(
                                () =>
                                  api.authenticated(
                                    `/conversations/${conversation.id}/members/${member.user.id}`,
                                    {
                                      role:
                                        member.role === 'admin'
                                          ? 'member'
                                          : 'admin',
                                    },
                                    'PATCH',
                                  ),
                                'Đã cập nhật vai trò.',
                              ),
                          },
                          {
                            text: 'Chuyển quyền sở hữu',
                            onPress: () =>
                              Alert.alert(
                                'Chuyển quyền sở hữu?',
                                `Bạn sẽ không còn là chủ nhóm sau khi chuyển cho ${member.user.displayName}.`,
                                [
                                  { text: 'Hủy', style: 'cancel' },
                                  {
                                    text: 'Chuyển quyền',
                                    style: 'destructive',
                                    onPress: () =>
                                      void run(
                                        () =>
                                          api.authenticated(
                                            `/conversations/${conversation.id}/transfer-ownership`,
                                            { userId: member.user.id },
                                          ),
                                        'Đã chuyển quyền sở hữu.',
                                      ),
                                  },
                                ],
                              ),
                          },
                          {
                            text: 'Xóa khỏi nhóm',
                            style: 'destructive',
                            onPress: () =>
                              Alert.alert(
                                'Xóa khỏi nhóm?',
                                member.user.displayName,
                                [
                                  { text: 'Hủy', style: 'cancel' },
                                  {
                                    text: 'Xóa',
                                    style: 'destructive',
                                    onPress: () =>
                                      void run(
                                        () =>
                                          api.authenticated(
                                            `/conversations/${conversation.id}/members/${member.user.id}`,
                                            undefined,
                                            'DELETE',
                                          ),
                                        'Đã xóa thành viên.',
                                      ),
                                  },
                                ],
                              ),
                          },
                          { text: 'Đóng', style: 'cancel' },
                        ],
                      )
                    }
                    style={styles.memberMenu}
                  >
                    <Text style={styles.memberMenuText}>•••</Text>
                  </Pressable>
                )}
                {manager && !self && !owner && member.role === 'member' && (
                  <Pressable
                    disabled={busy}
                    onPress={() =>
                      Alert.alert('Xóa khỏi nhóm?', member.user.displayName, [
                        { text: 'Hủy', style: 'cancel' },
                        {
                          text: 'Xóa',
                          style: 'destructive',
                          onPress: () =>
                            void run(
                              () =>
                                api.authenticated(
                                  `/conversations/${conversation.id}/members/${member.user.id}`,
                                  undefined,
                                  'DELETE',
                                ),
                              'Đã xóa thành viên.',
                            ),
                        },
                      ])
                    }
                    style={styles.memberMenu}
                  >
                    <Text style={styles.memberMenuText}>Xóa</Text>
                  </Pressable>
                )}
              </View>
            );
          })}
        </View>
      </>
    ),
    invite: () => (
      <>
        {isGroup && (
          <View
            style={[
              styles.infoCard,
              {
                alignItems: 'center',
                paddingVertical: 18,
                paddingHorizontal: 16,
                backgroundColor: '#fdf8f1',
                borderColor: '#e7d4c0',
              },
            ]}
          >
            <View
              style={{
                width: 48,
                height: 48,
                borderRadius: 24,
                backgroundColor: '#efd9c1',
                borderWidth: 2.5,
                borderColor: '#fffdf9',
                alignItems: 'center',
                justifyContent: 'center',
                marginBottom: 6,
              }}
            >
              <Text
                style={{ fontSize: 19, fontWeight: '800', color: '#7c3a19' }}
              >
                {Array.from(currentTitle.trim())[0]?.toUpperCase() ?? 'N'}
              </Text>
            </View>
            <Text
              numberOfLines={2}
              style={{
                fontSize: 15.5,
                fontWeight: '700',
                color: '#2d1e14',
                textAlign: 'center',
              }}
            >
              {currentTitle}
            </Text>
            <Text
              style={{
                fontSize: 12,
                fontWeight: '600',
                color: '#856f5d',
                marginTop: 2,
                marginBottom: 12,
              }}
            >
              Nhóm PingPong · {members.length} thành viên
            </Text>

            <View
              style={{
                width: 224,
                height: 224,
                borderRadius: 18,
                backgroundColor: '#ffffff',
                borderWidth: 1,
                borderColor: '#ede0d1',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              {qrLoading ? (
                <Text style={{ fontSize: 12.5, color: '#8c7563' }}>
                  Đang tạo mã QR…
                </Text>
              ) : qr?.id === conversation.id ? (
                <View
                  style={{ alignItems: 'center', justifyContent: 'center' }}
                >
                  <Image
                    accessibilityLabel="Mã QR mời vào nhóm"
                    source={{ uri: qr.image }}
                    style={{ width: 196, height: 196 }}
                  />
                  <View
                    style={{
                      position: 'absolute',
                      width: 34,
                      height: 34,
                      borderRadius: 10,
                      backgroundColor: '#b75020',
                      borderWidth: 3,
                      borderColor: '#ffffff',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Text
                      style={{
                        color: '#ffffff',
                        fontSize: 16,
                        fontWeight: '800',
                      }}
                    >
                      P
                    </Text>
                  </View>
                </View>
              ) : (
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() =>
                    void run(
                      async () => {
                        const res = await api.authenticated<{ image: string }>(
                          `/conversations/${conversation.id}/invite`,
                          {},
                        );
                        setQr({ id: conversation.id, image: res.image });
                      },
                      '',
                      false,
                    )
                  }
                  style={styles.smallSecondary}
                >
                  <Text style={styles.smallSecondaryText}>Tải mã QR</Text>
                </Pressable>
              )}
            </View>

            <Text
              style={{
                fontSize: 12,
                color: '#786352',
                marginTop: 10,
                textAlign: 'center',
              }}
            >
              Quét mã QR để tham gia nhóm trên PingPong
            </Text>

            {qr?.id === conversation.id && (
              <View
                style={{
                  flexDirection: 'row',
                  flexWrap: 'wrap',
                  justifyContent: 'center',
                  gap: 8,
                  marginTop: 12,
                }}
              >
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() =>
                    void run(
                      async () => {
                        const name = `ma-qr-nhom-${Date.now()}.png`;
                        const path = BlobUtil.fs.dirs.CacheDir + '/' + name;
                        await BlobUtil.fs.writeFile(
                          path,
                          qr.image.slice(qr.image.indexOf(',') + 1),
                          'base64',
                        );
                        try {
                          await BlobUtil.MediaCollection.copyToMediaStore(
                            { name, parentFolder: '', mimeType: 'image/png' },
                            'Download',
                            path,
                          );
                        } finally {
                          await BlobUtil.fs.unlink(path);
                        }
                      },
                      'Đã lưu mã QR vào thư mục tải xuống.',
                      false,
                    )
                  }
                  style={styles.smallPrimary}
                >
                  <Text style={styles.smallPrimaryText}>Lưu mã QR</Text>
                </Pressable>
                {manager && (
                  <Pressable
                    accessibilityRole="button"
                    disabled={busy}
                    onPress={() =>
                      Alert.alert(
                        'Đổi mã QR nhóm mới?',
                        'Ảnh mã QR cũ đã chia sẻ trước đó sẽ không còn hiệu lực.',
                        [
                          { text: 'Hủy', style: 'cancel' },
                          {
                            text: 'Đổi mã QR',
                            style: 'destructive',
                            onPress: () =>
                              void run(
                                async () => {
                                  await api.authenticated(
                                    `/conversations/${conversation.id}/invite`,
                                    undefined,
                                    'DELETE',
                                  );
                                  const fresh = await api.authenticated<{
                                    image: string;
                                  }>(
                                    `/conversations/${conversation.id}/invite`,
                                    {},
                                  );
                                  setQr({
                                    id: conversation.id,
                                    image: fresh.image,
                                  });
                                },
                                'Đã đổi mã QR nhóm mới.',
                                false,
                              ),
                          },
                        ],
                      )
                    }
                    style={styles.smallSecondary}
                  >
                    <Text style={styles.smallSecondaryText}>Đổi mã QR</Text>
                  </Pressable>
                )}
              </View>
            )}
          </View>
        )}
        {manager && remainingSlots === 0 && (
          <Text style={styles.pickerCount}>
            Nhóm đã đủ {capacity} thành viên.
          </Text>
        )}
        {manager && remainingSlots > 0 && availableFriends.length > 0 && (
          <View style={styles.infoCard}>
            <View style={styles.pickerHeading}>
              <Text style={styles.infoSectionTitle}>Thêm thành viên</Text>
              <Text style={styles.pickerCount}>
                {selectedIds.length} đã chọn · Còn {remainingSlots} chỗ
              </Text>
            </View>
            {availableFriends.length > 4 && (
              <View style={styles.searchBarCompact}>
                <Text style={styles.searchIcon}>⌕</Text>
                <TextInput
                  accessibilityLabel="Lọc bạn bè để thêm vào nhóm"
                  onChangeText={setFriendFilter}
                  placeholder="Tìm bạn bè…"
                  placeholderTextColor="#8c7662"
                  style={styles.searchInput}
                  value={friendFilter}
                />
              </View>
            )}
            <View style={styles.addMemberList}>
              {filteredFriends.map(friend => {
                const checked = selectedIds.includes(friend.id);
                return (
                  <Pressable
                    key={friend.id}
                    accessibilityRole="checkbox"
                    disabled={
                      busy || (!checked && selectedIds.length >= remainingSlots)
                    }
                    accessibilityState={{
                      checked,
                      disabled:
                        busy ||
                        (!checked && selectedIds.length >= remainingSlots),
                    }}
                    onPress={() =>
                      setSelectedIds(prev =>
                        checked
                          ? prev.filter(id => id !== friend.id)
                          : [...prev, friend.id].slice(0, remainingSlots),
                      )
                    }
                    style={[
                      styles.addMemberOption,
                      checked && styles.addMemberOptionActive,
                    ]}
                  >
                    <Avatar peer={friend} size={34} />
                    <Text style={styles.addMemberName}>
                      {friend.displayName}
                    </Text>
                    <View
                      style={[
                        styles.checkbox,
                        checked && styles.checkboxChecked,
                      ]}
                    >
                      <Text style={styles.checkboxText}>
                        {checked ? '✓' : ''}
                      </Text>
                    </View>
                  </Pressable>
                );
              })}
            </View>
            <Pressable
              disabled={
                busy ||
                !selectedIds.length ||
                selectedIds.length > remainingSlots
              }
              onPress={() =>
                void run(
                  async () => {
                    for (const id of selectedIds) {
                      await api.authenticated(
                        `/conversations/${conversation.id}/members`,
                        { userId: id },
                      );
                    }
                    setSelectedIds([]);
                  },
                  selectedIds.length > 1
                    ? `Đã thêm ${selectedIds.length} thành viên.`
                    : 'Đã thêm thành viên.',
                )
              }
              style={[
                styles.compactPrimary,
                (busy ||
                  !selectedIds.length ||
                  selectedIds.length > remainingSlots) &&
                  styles.disabled,
              ]}
            >
              <Text style={styles.compactPrimaryText}>
                {selectedIds.length > 1
                  ? `Thêm ${selectedIds.length} thành viên`
                  : 'Thêm vào nhóm'}
              </Text>
            </Pressable>
          </View>
        )}
      </>
    ),
    settings: () => (
      <>
        {manager && (
          <View style={styles.infoCard}>
            <Text style={styles.infoSectionTitle}>Tên nhóm</Text>
            <TextInput
              editable={!busy}
              maxLength={200}
              onChangeText={setRename}
              style={styles.input}
              value={rename}
            />
            <Pressable
              disabled={
                busy || !rename.trim() || rename.trim() === currentTitle
              }
              onPress={() =>
                void run(async () => {
                  await api.authenticated(
                    `/conversations/${conversation.id}`,
                    { title: rename.trim() },
                    'PATCH',
                  );
                  onTitle(rename.trim());
                }, 'Đã đổi tên nhóm.')
              }
              style={styles.compactPrimary}
            >
              <Text style={styles.compactPrimaryText}>Lưu tên nhóm</Text>
            </Pressable>
          </View>
        )}
        <View style={styles.infoCard}>
          <Text style={styles.infoSectionTitle}>Tùy chỉnh đoạn chat</Text>
          <Text
            style={[styles.infoCaption, { marginTop: 0, marginBottom: 10 }]}
          >
            Biệt danh và nền được hiển thị cho mọi thành viên trong đoạn chat
            này.
          </Text>
          {members.length > 0 && activeTargetMember && (
            <View style={{ marginBottom: 14 }}>
              <Text style={[styles.fieldLabel, { marginTop: 4 }]}>
                Đặt biệt danh cho
              </Text>
              <View style={styles.nicknameMemberChips}>
                {members.map(m => {
                  const selected = m.id === activeTargetMember.id;
                  return (
                    <Pressable
                      key={m.id}
                      onPress={() => setTargetMemberId(m.id)}
                      style={[
                        styles.nicknameMemberChip,
                        selected && styles.nicknameMemberChipActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.nicknameMemberChipText,
                          selected && styles.nicknameMemberChipTextActive,
                        ]}
                      >
                        {m.user.displayName}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <TextInput
                editable={!busy}
                maxLength={50}
                onChangeText={setNicknameDraft}
                placeholder="Nhập biệt danh (để trống để dùng tên gốc)"
                placeholderTextColor="#8c7662"
                style={styles.input}
                value={nicknameDraft}
              />
              <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
                <Pressable
                  disabled={busy}
                  onPress={() =>
                    void run(
                      async () => {
                        const res = await api.authenticated<{
                          conversation: api.Conversation;
                        }>(
                          `/conversations/${conversation.id}/members/${activeTargetMember.id}/nickname`,
                          { nickname: nicknameDraft.trim() },
                          'PATCH',
                        );
                        onNicknamesChange?.(res.conversation.nicknames ?? {});
                      },
                      'Đã cập nhật biệt danh.',
                      false,
                    )
                  }
                  style={styles.smallPrimary}
                >
                  <Text style={styles.smallPrimaryText}>Lưu biệt danh</Text>
                </Pressable>
                {!!(
                  nicknames[activeTargetMember.id] ||
                  nicknames[activeTargetMember.user.id]
                ) && (
                  <Pressable
                    disabled={busy}
                    onPress={() =>
                      void run(
                        async () => {
                          const res = await api.authenticated<{
                            conversation: api.Conversation;
                          }>(
                            `/conversations/${conversation.id}/members/${activeTargetMember.id}/nickname`,
                            { nickname: '' },
                            'PATCH',
                          );
                          setNicknameDraft('');
                          onNicknamesChange?.(res.conversation.nicknames ?? {});
                        },
                        'Đã khôi phục tên gốc.',
                        false,
                      )
                    }
                    style={styles.smallSecondary}
                  >
                    <Text style={styles.smallSecondaryText}>
                      Khôi phục tên gốc
                    </Text>
                  </Pressable>
                )}
              </View>
            </View>
          )}
          <Text style={[styles.fieldLabel, { marginTop: 2 }]}>
            Nền đoạn chat
          </Text>
          <View style={styles.themeSwatchGrid}>
            {THEME_OPTIONS.map(([val, label, swatchColor, proOnly]) => {
              const active = currentBackground === val;
              const isProUser = Boolean(
                user.isBusiness || user.businessTier === 'pro',
              );
              const locked = Boolean(proOnly && !isProUser);
              return (
                <Pressable
                  key={val}
                  disabled={busy}
                  onPress={() => {
                    if (locked) {
                      if (onOpenBusiness) {
                        Alert.alert(
                          'Đặc quyền Business Pro',
                          'Nền đoạn chat này dành riêng cho tài khoản PingPong Business Pro.',
                          [
                            { text: 'Đóng', style: 'cancel' },
                            {
                              text: 'Xem gói Business',
                              onPress: () => {
                                onClose();
                                onOpenBusiness();
                              },
                            },
                          ],
                        );
                      } else {
                        setError(
                          'Nền đoạn chat này là đặc quyền của gói Business Pro.',
                        );
                      }
                      return;
                    }
                    void run(
                      async () => {
                        const res = await api.authenticated<{
                          conversation: api.Conversation;
                        }>(
                          `/conversations/${conversation.id}/background`,
                          { background: val },
                          'PATCH',
                        );
                        onBackgroundChange?.(
                          res.conversation.background ?? val,
                        );
                      },
                      'Đã cập nhật nền đoạn chat.',
                      false,
                    );
                  }}
                  style={[
                    styles.themeSwatchOption,
                    active && styles.themeSwatchOptionActive,
                    locked && { opacity: 0.72 },
                  ]}
                >
                  <View
                    style={[
                      styles.themeSwatchCircle,
                      { backgroundColor: swatchColor },
                    ]}
                  />
                  <Text style={styles.themeSwatchLabel}>
                    {label}
                    {proOnly ? ' · Pro' : ''}
                  </Text>
                  {active ? (
                    <Text style={{ color: '#b75020', fontWeight: '800' }}>
                      ✓
                    </Text>
                  ) : locked ? (
                    <Text style={{ color: '#8a5a19', fontSize: 11 }}>🔒</Text>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
        </View>
        {owner &&
          capacity === GROUP_MEMBER_LIMIT &&
          (() => {
            const hasBusiness = Boolean(user.isBusiness || user.businessTier);
            return (
              <View
                style={[
                  styles.infoCard,
                  {
                    backgroundColor: '#fffaf2',
                    borderColor: '#e7cfa8',
                    gap: 8,
                  },
                ]}
              >
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 6,
                    flexWrap: 'wrap',
                  }}
                >
                  <Text style={styles.infoSectionTitle}>
                    Nâng cấp lên Cộng đồng
                  </Text>
                  {!hasBusiness && (
                    <View
                      style={{
                        paddingHorizontal: 8,
                        paddingVertical: 2,
                        borderRadius: 999,
                        backgroundColor: '#f3dcb0',
                        borderWidth: 1,
                        borderColor: '#d9ab5d',
                      }}
                    >
                      <Text
                        style={{
                          fontSize: 10.5,
                          fontWeight: '800',
                          color: '#6b3908',
                        }}
                      >
                        Business
                      </Text>
                    </View>
                  )}
                </View>
                <Text style={{ fontSize: 12.5, color: '#755b43' }}>
                  {hasBusiness
                    ? 'Mở rộng giới hạn nhóm lên tới 1.000 thành viên với đặc quyền PingPong Business.'
                    : 'Đăng ký PingPong Business để mở rộng giới hạn nhóm từ 100 lên tới 1.000 thành viên.'}
                </Text>
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  style={[styles.smallPrimary, { alignSelf: 'flex-start' }]}
                  onPress={() => {
                    if (!hasBusiness) {
                      onClose();
                      onOpenBusiness?.();
                      return;
                    }
                    Alert.alert(
                      'Nâng cấp lên Cộng đồng?',
                      'Kích hoạt chế độ Cộng đồng (tối đa 1.000 thành viên) cho nhóm này theo hạn mức gói Business của bạn?',
                      [
                        { text: 'Hủy', style: 'cancel' },
                        {
                          text: 'Nâng cấp',
                          onPress: () =>
                            void run(async () => {
                              const { conversation: updated } =
                                await api.authenticated<{
                                  conversation: api.Conversation;
                                }>(
                                  `/conversations/${conversation.id}/community`,
                                  {},
                                );
                              setCapacity(
                                updated.memberLimit ?? GROUP_MEMBER_LIMIT,
                              );
                            }, 'Đã nâng cấp lên cộng đồng.'),
                        },
                      ],
                    );
                  }}
                >
                  <Text style={styles.smallPrimaryText}>
                    {hasBusiness ? 'Nâng cấp' : 'Xem gói Business'}
                  </Text>
                </Pressable>
              </View>
            );
          })()}
      </>
    ),
    privacy: () => (
      <>
        {!isGroup && conversation.peer && (
          <Pressable
            disabled={busy}
            onPress={() =>
              setReportTarget({
                targetType: 'user',
                targetId: conversation.peer!.id,
                label: conversation.peer!.displayName,
              })
            }
            style={[styles.dangerWide, { marginBottom: 10 }]}
          >
            <Text style={styles.dangerWideText}>
              Báo cáo {conversation.peer.displayName}
            </Text>
          </Pressable>
        )}
        <Pressable
          disabled={busy}
          onPress={() =>
            Alert.alert(
              'Xóa lịch sử trò chuyện?',
              'Toàn bộ tin nhắn trước thời điểm này sẽ bị xóa khỏi tài khoản và thiết bị của bạn. Người khác vẫn giữ nguyên lịch sử của họ.',
              [
                { text: 'Hủy', style: 'cancel' },
                {
                  text: 'Xóa lịch sử',
                  style: 'destructive',
                  onPress: () =>
                    void run(
                      async () => {
                        const result = await api.authenticated<{
                          clearedAfterSequence: string;
                        }>(
                          `/conversations/${conversation.id}/history`,
                          undefined,
                          'DELETE',
                        );
                        onClearHistory(result.clearedAfterSequence);
                      },
                      '',
                      false,
                    ),
                },
              ],
            )
          }
          style={[styles.dangerWide, isGroup && { marginBottom: 10 }]}
        >
          <Text style={styles.dangerWideText}>Xóa lịch sử trò chuyện</Text>
        </Pressable>
        {isGroup && owner && (
          <Pressable
            disabled={busy}
            onPress={() => {
              const isCommunity = capacity > GROUP_MEMBER_LIMIT;
              Alert.alert(
                isCommunity ? 'Giải tán cộng đồng?' : 'Giải tán nhóm?',
                isCommunity
                  ? 'Mọi thành viên sẽ không còn truy cập được, liên kết mời sẽ bị hủy và hạn mức cộng đồng Business sẽ được khôi phục.'
                  : 'Mọi thành viên sẽ không còn truy cập được và liên kết mời cũ sẽ bị hủy.',
                [
                  { text: 'Hủy', style: 'cancel' },
                  {
                    text: isCommunity ? 'Giải tán cộng đồng' : 'Giải tán nhóm',
                    style: 'destructive',
                    onPress: () =>
                      void run(
                        async () => {
                          await api.authenticated(
                            `/conversations/${conversation.id}`,
                            undefined,
                            'DELETE',
                          );
                          onLeave();
                        },
                        '',
                        false,
                      ),
                  },
                ],
              );
            }}
            style={styles.dangerWide}
          >
            <Text style={styles.dangerWideText}>
              {capacity > GROUP_MEMBER_LIMIT
                ? 'Giải tán cộng đồng'
                : 'Giải tán nhóm'}
            </Text>
          </Pressable>
        )}
        {isGroup && !owner && (
          <Pressable
            disabled={busy}
            onPress={() =>
              Alert.alert(
                'Rời nhóm?',
                'Bạn sẽ không thể xem tin nhắn mới sau khi rời nhóm.',
                [
                  { text: 'Ở lại', style: 'cancel' },
                  {
                    text: 'Rời nhóm',
                    style: 'destructive',
                    onPress: () =>
                      void run(
                        async () => {
                          await api.authenticated(
                            `/conversations/${conversation.id}/members/${user.id}`,
                            undefined,
                            'DELETE',
                          );
                          onLeave();
                        },
                        '',
                        false,
                      ),
                  },
                ],
              )
            }
            style={styles.dangerWide}
          >
            <Text style={styles.dangerWideText}>Rời nhóm</Text>
          </Pressable>
        )}
      </>
    ),
  };
  return (
    <KeyboardAvoidingView behavior="padding" style={styles.page}>
      <View style={styles.chatHeader}>
        <Pressable
          onPress={onClose}
          style={({ pressed }) => [
            styles.backButton,
            pressed && styles.infoButtonActive,
          ]}
        >
          <UiGlyph name="back" color="#b75020" size={18} />
        </Pressable>
        <Text style={styles.infoHeaderTitle}>
          {isGroup ? 'Thông tin nhóm' : 'Thông tin trò chuyện'}
        </Text>
      </View>
      <ScrollView
        contentContainerStyle={[
          styles.infoScreen,
          { paddingBottom: Math.max(insets.bottom, 16) + 24 },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.infoHero}>
          <Avatar
            peer={{
              id: conversation.peer?.id ?? conversation.id,
              displayName: currentTitle,
              avatarUrl: conversation.peer?.avatarUrl,
            }}
            size={72}
          />
          <Text style={styles.infoTitle}>{currentTitle}</Text>
          <Text style={styles.infoCaption}>
            {isGroup
              ? `${members.length}/${capacity} thành viên · ${
                  conversation.membership.role === 'owner'
                    ? 'Bạn là chủ nhóm'
                    : conversation.membership.role === 'admin'
                      ? 'Bạn là quản trị viên'
                      : 'Bạn là thành viên'
                }`
              : 'Cuộc trò chuyện riêng'}
          </Text>
        </View>
        {!!notice && (
          <View style={styles.listSuccessNotice}>
            <Text style={styles.successNoticeText}>{notice}</Text>
          </View>
        )}
        {!!error && (
          <View style={styles.listNotice}>
            <InlineNotice message={error} onRetry={() => void refresh()} />
          </View>
        )}
        {isGroup ? (
          groupInfoSections.map(([key, title]) => {
            const expanded = openSection === key;
            return (
              <View key={key}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded }}
                  onPress={() => setOpenSection(expanded ? undefined : key)}
                  style={({ pressed }) => [
                    styles.groupInfoToggle,
                    pressed && styles.infoButtonActive,
                  ]}
                >
                  <Text style={styles.groupInfoLabel}>{title}</Text>
                  <View
                    style={expanded && { transform: [{ rotate: '180deg' }] }}
                  >
                    <UiGlyph name="chevronDown" size={16} color="#87502b" />
                  </View>
                </Pressable>
                {expanded && sections[key]()}
              </View>
            );
          })
        ) : (
          <>
            {sections.settings()}
            {sections.members()}
            {sections.privacy()}
          </>
        )}
      </ScrollView>
      <ReportModal
        target={reportTarget}
        onClose={() => setReportTarget(undefined)}
      />
    </KeyboardAvoidingView>
  );
}

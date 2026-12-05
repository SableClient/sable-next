import type { Component } from 'svelte';

import BookmarkIcon from 'phosphor-svelte/lib/BookmarkSimpleIcon';
import CheckSquareIcon from 'phosphor-svelte/lib/CheckSquareIcon';
import CodeIcon from 'phosphor-svelte/lib/CodeIcon';
import CopyIcon from 'phosphor-svelte/lib/CopyIcon';
import DownloadIcon from 'phosphor-svelte/lib/DownloadSimpleIcon';
import FileArrowDownIcon from 'phosphor-svelte/lib/FileArrowDownIcon';
import GlobeIcon from 'phosphor-svelte/lib/GlobeIcon';
import ImageIcon from 'phosphor-svelte/lib/ImageIcon';
import FavoriteIcon from 'phosphor-svelte/lib/HeartIcon';
import ForwardIcon from 'phosphor-svelte/lib/ShareFatIcon';
import GavelIcon from 'phosphor-svelte/lib/GavelIcon';
import HistoryIcon from 'phosphor-svelte/lib/ClockCounterClockwiseIcon';
import PinIcon from 'phosphor-svelte/lib/PushPinIcon';
import ReportIcon from 'phosphor-svelte/lib/FlagIcon';
import UnpinIcon from 'phosphor-svelte/lib/PushPinSlashIcon';
import EditIcon from 'phosphor-svelte/lib/PencilSimpleIcon';
import EyeSlashIcon from 'phosphor-svelte/lib/EyeSlashIcon';
import EyeIcon from 'phosphor-svelte/lib/EyeIcon';
import EmojiIcon from 'phosphor-svelte/lib/SmileyIcon';
import EraserIcon from 'phosphor-svelte/lib/EraserIcon';
import MarkUnreadIcon from 'phosphor-svelte/lib/CircleDashedIcon';
import LinkIcon from 'phosphor-svelte/lib/LinkIcon';
import LinkSimpleIcon from 'phosphor-svelte/lib/LinkSimpleIcon';
import LinkBreakIcon from 'phosphor-svelte/lib/LinkBreakIcon';
import ReceiptIcon from 'phosphor-svelte/lib/EyeIcon';
import ReplyIcon from 'phosphor-svelte/lib/ArrowBendUpLeftIcon';
import ShareIcon from 'phosphor-svelte/lib/ShareNetworkIcon';
import StealIcon from 'phosphor-svelte/lib/StickerIcon';
import ThreadIcon from 'phosphor-svelte/lib/ScribbleLoopIcon';
import TrashIcon from 'phosphor-svelte/lib/TrashIcon';
import UserSwitchIcon from 'phosphor-svelte/lib/UserSwitchIcon';

export type MessageActions = {
  roomId?: string;
  onReact?: (emoji: string) => void;
  onAddReaction?: () => void;
  onViewReactions?: () => void;
  onReadReceipts?: () => void;
  onEditHistory?: () => void;
  onMarkUnread?: () => void;
  onSelect?: () => void;
  onReply?: () => void;
  onOpenThread?: () => void;
  onEdit?: () => void;
  onReproxy?: () => void;
  onDelete?: () => void;
  deleteLabel?: string;
  onCancelSend?: () => void;
  onCopyText?: () => void;
  copyTextLabel?: string;
  onCopyLink?: () => void;
  onCopyMatrixLink?: () => void;
  linkDestination?: string;
  onCopyHref?: () => void;
  onShareHref?: () => void;
  onPin?: () => void;
  onBookmark?: () => void;
  onForward?: () => void;
  onRemoveLinkPreviews?: () => void;
  onDownload?: () => void;
  onSaveToPhotos?: () => void;
  onFavoriteGif?: () => void;
  gifFavorited?: boolean;
  onStealEmotes?: () => void;
  onDownloadEmotes?: () => void;
  stealCount?: number;
  onReport?: () => void;
  onMeowlnirBan?: () => void;
  onViewSource?: () => void;
  onViewRedacted?: () => void;
  redactedRevealed?: boolean;
  onRemoveRedactionReason?: () => void;
  pinned?: boolean;
  bookmarked?: boolean;
};

export type MessageMenuRow = {
  key: string;
  label: string;
  icon: Component<{ class?: string; weight?: 'regular' | 'bold' }>;
  mirrored?: boolean;
  run: () => void;
  destructive?: boolean;
  separated?: boolean;
};

export function messageMenuRows(actions: MessageActions): MessageMenuRow[] {
  const rows: MessageMenuRow[] = [];

  if (actions.onReply) {
    rows.push({
      key: 'reply',
      label: 'timeline.reply',
      icon: ReplyIcon,
      mirrored: true,
      run: actions.onReply,
    });
  }
  if (actions.onOpenThread) {
    rows.push({
      key: 'thread',
      label: 'timeline.replyInThread',
      icon: ThreadIcon,
      run: actions.onOpenThread,
    });
  }
  if (actions.onEdit) {
    rows.push({ key: 'edit', label: 'timeline.editMessage', icon: EditIcon, run: actions.onEdit });
  }
  if (actions.onReproxy) {
    rows.push({
      key: 'reproxy',
      label: 'timeline.reproxyMessage',
      icon: UserSwitchIcon,
      run: actions.onReproxy,
    });
  }
  if (actions.onCopyText) {
    rows.push({
      key: 'copy',
      label: actions.copyTextLabel ?? 'timeline.copyMessage',
      icon: CopyIcon,
      run: actions.onCopyText,
    });
  }
  if (actions.onCopyHref) {
    rows.push({
      key: 'href',
      label: 'timeline.copyLink',
      icon: LinkSimpleIcon,
      run: actions.onCopyHref,
    });
  }
  if (actions.onShareHref) {
    rows.push({
      key: 'share-href',
      label: 'timeline.shareLink',
      icon: ShareIcon,
      run: actions.onShareHref,
    });
  }
  if (actions.onCopyMatrixLink) {
    rows.push({
      key: 'matrix-link',
      label: 'timeline.copyMatrixLink',
      icon: LinkIcon,
      run: actions.onCopyMatrixLink,
    });
  }
  if (actions.onCopyLink) {
    rows.push({
      key: 'link',
      label: 'timeline.copyExternalLink',
      icon: GlobeIcon,
      run: actions.onCopyLink,
    });
  }
  if (actions.onPin) {
    rows.push({
      key: 'pin',
      label: actions.pinned ? 'timeline.unpinMessage' : 'timeline.pinMessage',
      icon: actions.pinned ? UnpinIcon : PinIcon,
      run: actions.onPin,
    });
  }
  if (actions.onBookmark) {
    rows.push({
      key: 'bookmark',
      label: actions.bookmarked ? 'timeline.unbookmarkMessage' : 'timeline.bookmarkMessage',
      icon: BookmarkIcon,
      run: actions.onBookmark,
    });
  }
  if (actions.onForward) {
    rows.push({
      key: 'forward',
      label: 'timeline.forwardMessage',
      icon: ForwardIcon,
      mirrored: true,
      run: actions.onForward,
    });
  }
  if (actions.onRemoveLinkPreviews) {
    rows.push({
      key: 'remove-link-previews',
      label: 'timeline.removeLinkPreviews',
      icon: LinkBreakIcon,
      run: actions.onRemoveLinkPreviews,
    });
  }
  if (actions.onDownload) {
    rows.push({
      key: 'download',
      label: 'common.download',
      icon: DownloadIcon,
      run: actions.onDownload,
    });
  }
  if (actions.onSaveToPhotos) {
    rows.push({
      key: 'save-to-photos',
      label: 'viewer.saveToPhotos',
      icon: ImageIcon,
      run: actions.onSaveToPhotos,
    });
  }
  if (actions.onFavoriteGif) {
    rows.push({
      key: 'favorite-gif',
      label: actions.gifFavorited ? 'composer.gifUnfavorite' : 'composer.gifFavorite',
      icon: FavoriteIcon,
      run: actions.onFavoriteGif,
    });
  }
  if (actions.onStealEmotes) {
    rows.push({
      key: 'steal-emotes',
      label: actions.stealCount === 1 ? 'emotes.stealOne' : 'emotes.stealMany',
      icon: StealIcon,
      run: actions.onStealEmotes,
    });
  }
  if (actions.onDownloadEmotes) {
    rows.push({
      key: 'download-emotes',
      label: actions.stealCount === 1 ? 'emotes.downloadOne' : 'emotes.downloadMany',
      icon: FileArrowDownIcon,
      run: actions.onDownloadEmotes,
    });
  }
  if (actions.onSelect) {
    rows.push({
      key: 'select',
      label: 'timeline.selectMessage',
      icon: CheckSquareIcon,
      run: actions.onSelect,
      separated: true,
    });
  }
  if (actions.onMarkUnread) {
    rows.push({
      key: 'mark-unread',
      label: 'timeline.markUnread',
      icon: MarkUnreadIcon,
      run: actions.onMarkUnread,
      separated: !actions.onSelect,
    });
  }
  if (actions.onViewReactions) {
    rows.push({
      key: 'reactions',
      label: 'timeline.viewReactions',
      icon: EmojiIcon,
      run: actions.onViewReactions,
    });
  }
  if (actions.onReadReceipts) {
    rows.push({
      key: 'receipts',
      label: 'common.readReceipts',
      icon: ReceiptIcon,
      run: actions.onReadReceipts,
    });
  }
  if (actions.onEditHistory) {
    rows.push({
      key: 'edit-history',
      label: 'timeline.editHistory',
      icon: HistoryIcon,
      run: actions.onEditHistory,
    });
  }
  if (actions.onViewSource) {
    rows.push({
      key: 'source',
      label: 'common.viewSource',
      icon: CodeIcon,
      run: actions.onViewSource,
    });
  }
  if (actions.onViewRedacted) {
    rows.push({
      key: 'view-redacted',
      label: actions.redactedRevealed ? 'timeline.hideRedacted' : 'timeline.viewRedacted',
      icon: actions.redactedRevealed ? EyeSlashIcon : EyeIcon,
      run: actions.onViewRedacted,
    });
  }
  if (actions.onRemoveRedactionReason) {
    rows.push({
      key: 'remove-redaction-reason',
      label: 'timeline.removeDeletionReason',
      icon: EraserIcon,
      run: actions.onRemoveRedactionReason,
    });
  }
  if (actions.onReport) {
    rows.push({
      key: 'report',
      label: 'timeline.reportMessage',
      icon: ReportIcon,
      run: actions.onReport,
      separated: true,
    });
  }
  if (actions.onMeowlnirBan) {
    rows.push({
      key: 'meowlnir-ban',
      label: 'timeline.meowlnirBanSender',
      icon: GavelIcon,
      run: actions.onMeowlnirBan,
      destructive: true,
      separated: !actions.onReport,
    });
  }
  if (actions.onCancelSend) {
    rows.push({
      key: 'cancel-send',
      label: 'timeline.cancelSend',
      icon: TrashIcon,
      run: actions.onCancelSend,
      destructive: true,
    });
  }
  if (actions.onDelete) {
    rows.push({
      key: 'delete',
      label: actions.deleteLabel ?? 'timeline.deleteMessage',
      icon: TrashIcon,
      run: actions.onDelete,
      destructive: true,
      separated: true,
    });
  }

  return rows;
}

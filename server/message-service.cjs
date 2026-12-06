"use strict";

const crypto = require("node:crypto");
const { findUser,findConversation,canAccessConversation,dmPeer,isBlockedEither,canModerateConversation,roomPermission } = require("./model.cjs");
const { mentionedUsers,addNotification } = require("./events.cjs");

// Domain service: authorization and construction are performed inside the
// shared write queue. The repository owns the persistence transaction.
function createMessageService({store,cleanLine,cleanText,nowIso,conversationUsesMls,assertSocketAccess,roomPostingError,usersForConversation,notificationAllowed,dispatchEvent}) {
  async function createTextMessage({ senderId, conversationId, text: rawText, replyToId = null, clientId = null, silent = false, threadRootId = null, sessionId = null }) {
    const normalizedConversationId = cleanLine(conversationId, 64);
    if (conversationUsesMls(normalizedConversationId)) {
      throw Object.assign(new Error("Legacy secure history доступна только для чтения."), { code: "LEGACY_READ_ONLY", status: 410 });
    }
    const text = cleanText(rawText);
    if (!text) throw Object.assign(new Error("Сообщение пустое."), { code: "MESSAGE_EMPTY" });
    const safeClientId = /^[a-zA-Z0-9_-]{8,80}$/.test(String(clientId ?? "")) ? String(clientId) : null;
    const result = await store.messages.append((state, messages) => {
      if (conversationUsesMls(normalizedConversationId)) throw Object.assign(new Error("Legacy secure history доступна только для чтения."), { code: "LEGACY_READ_ONLY", status: 410 });
      if (sessionId) assertSocketAccess(state, senderId, sessionId);
      const sender = findUser(state, senderId);
      const conversation = findConversation(state, normalizedConversationId);
      if (!sender || !canAccessConversation(state, conversation, senderId)) throw Object.assign(new Error("Чат недоступен."), { code: "FORBIDDEN" });
      const peer = dmPeer(state, conversation, senderId);
      if (peer && isBlockedEither(state, senderId, peer.id)) throw Object.assign(new Error("Отправка недоступна из-за блокировки."), { code: "CONTACT_BLOCKED" });
      const duplicate = messages.findByClientId(senderId,safeClientId);
      if (duplicate) {
        if (duplicate.conversationId !== conversation.id) throw Object.assign(new Error("Ключ сообщения уже использован в другом чате."), { code: "IDEMPOTENCY_CONFLICT" });
        return { duplicate:true, result:{message:duplicate,conversation,duplicate:true,recipients:usersForConversation(state,conversation),event:null} };
      }
      const posting = roomPostingError(state, conversation, senderId, "text", messages);
      if (posting) throw Object.assign(new Error(posting.message), { code: posting.code, retryAfter: posting.retryAfter });
      const reference = (id) => {
        const message = messages.findById(id);
        return message?.conversationId===conversation.id && !message.deletedAt &&
          (!message.pendingApproval || message.senderId===senderId || canModerateConversation(state,conversation,senderId) ||
            (conversation.type==="room" && roomPermission(state,conversation.roomId,senderId,"room.manage_reports"))) ? message : null;
      };
      const reply = reference(replyToId);
      if (replyToId && !reply) throw Object.assign(new Error("Исходное сообщение не найдено."), { code: "REPLY_NOT_FOUND" });
      const root = reference(threadRootId);
      if (threadRootId && !root) throw Object.assign(new Error("Ветка обсуждения не найдена."), { code: "THREAD_NOT_FOUND" });
      const recipients = usersForConversation(state, conversation);
      const mentions = mentionedUsers(state, text, recipients).map((user) => user.id);
      const room = conversation.type === "room" ? state.rooms.find((item) => item.id === conversation.roomId) : null;
      const canReview = conversation.type === "room" && (canModerateConversation(state, conversation, senderId) || roomPermission(state, conversation.roomId, senderId, "room.manage_reports"));
      const pendingApproval = Boolean(room?.preapproveMessages && !canReview);
      const createdAt = nowIso();
      const message = {
        id: crypto.randomUUID(), conversationId: conversation.id, senderId, type: "text", text,
        fileId: null, replyToId: reply?.id ?? null, threadRootId: root?.id ?? null,
        forwardedFromId: null, forwardedSnapshot: null, clientId: safeClientId,
        silent: Boolean(silent), mentions, pendingApproval,
        createdAt, updatedAt: null, deletedAt: null, pinnedAt: null, pinnedBy: null,
      };
      const event = { type: pendingApproval ? "message.awaiting_approval" : "message.created", actorId: senderId, conversationId: conversation.id, roomId: conversation.roomId, payload: { messageId: message.id, type: message.type, silent: message.silent } };
      const notifications = { users:state.users, notificationEvents:[] };
      if (!silent && !pendingApproval) {
        for (const recipientId of recipients.filter((id) => id !== senderId)) {
          const mentioned = mentions.includes(recipientId);
          const replied = reply?.senderId === recipientId;
          if (!notificationAllowed(state, recipientId, conversation.id, mentioned || replied)) continue;
          addNotification(notifications, recipientId, mentioned ? "message.mention" : replied ? "message.reply" : "message.new", { conversationId: conversation.id, messageId: message.id, senderId });
        }
      }
      const visibleRecipients = pendingApproval
        ? recipients.filter((id) => id === senderId || canModerateConversation(state, conversation, id) || roomPermission(state, conversation.roomId, id, "room.manage_reports"))
        : recipients;
      return { message, event, notifications:notifications.notificationEvents, result:{conversation,duplicate:false,recipients:visibleRecipients} };
    });
    if (result.event) dispatchEvent(result.event);
    return result;
  }

  return {createTextMessage};
}

module.exports={createMessageService};

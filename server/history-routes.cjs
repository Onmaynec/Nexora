"use strict";

const {findConversation,canAccessConversation,canModerateConversation,roomPermission,serializeMessage}=require("./model.cjs");

function mountHistoryRoutes({app,store,authRequired,apiError,legacyJson,cleanLine,LIMITS}) {
  app.get("/api/conversations/:id/messages", authRequired, (request, response) => {
    const viewerId = request.nexora.user.id;
    const state = store.read();
    const conversation = findConversation(state, request.params.id);
    if (!canAccessConversation(state, conversation, viewerId)) return apiError(response, 403, "Чат недоступен.", "FORBIDDEN");
    const canReview = canModerateConversation(state, conversation, viewerId)
      || (conversation.type === "room" && roomPermission(state, conversation.roomId, viewerId, "room.manage_reports"));
    const cursorFor = (message) => message ? { createdAt: message.createdAt, id: message.id } : null;
    const aroundId = cleanLine(request.query.around, 64);
    if (aroundId) {
      const page=store.messages.readAround(conversation.id,{viewerId,canReview,anchorId:aroundId,limit:LIMITS.historyPage});
      if(!page) return apiError(response,404,"Сообщение не найдено.");
      return legacyJson(request, response, "history", {
        ok: true,
        messages: page.messages.map((message) => serializeMessage(state,message,viewerId,store.messages)),
        hasMore: page.hasMore,
        nextCursor: page.hasMore ? cursorFor(page.messages[0]) : null,
        hasMoreAfter: page.hasMoreAfter,
        anchorId: aroundId,
      });
    }
    const before = request.query.before ? Date.parse(request.query.before) : Number.POSITIVE_INFINITY;
    const beforeId = request.query.beforeId;
    if ((request.query.before && !Number.isFinite(before)) ||
        (beforeId != null && (!request.query.before || typeof beforeId !== "string" || !/^[a-zA-Z0-9_-]{1,160}$/.test(beforeId)))) {
      return apiError(response, 400, "Некорректный курсор истории.", "VALIDATION_FAILED");
    }
    const page = store.readHistoryPage(conversation.id, { viewerId, canReview, before, beforeId, limit: LIMITS.historyPage });
    const messages = page.messages.map((message) => serializeMessage(state,message,viewerId,store.messages));
    legacyJson(request, response, "history", { ok: true, messages, hasMore: page.hasMore, nextCursor: page.hasMore ? cursorFor(page.messages[0]) : null, hasMoreAfter: false });
  });

}

module.exports={mountHistoryRoutes};

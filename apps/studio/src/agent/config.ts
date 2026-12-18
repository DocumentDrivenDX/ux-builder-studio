/* The agent provider's seams: the studio API starts turns; the tab's OUI
   snapshot and the page's knowledge ride every turn. */
import type { AgentClientConfig } from "@ouispec/agent-react";
import { resolveKnowledge } from "@ouispec/bindings";
import { ouiRuntime, uiKnowledge } from "./oui-runtime";
import { STUDIO_ATTACHMENT_LIMITS, isDocumentSetUpload, mediaTypeOf, unreadableReason } from "../attachment-types";
import { expertContext } from "./expert-settings";

/* One file into a conversation's file area, with its progress. The bytes are
   the body; the name and type ride in headers. Refused files reject with the
   studio's reason, which the composer shows on the file's chip. */
function uploadFile(file: File, { conversationId, signal, onProgress }: { conversationId: string; signal: AbortSignal; onProgress?: (f: number) => void }) {
  // A .zip is a document set (server/document-set.ts); anything else must be a kind the App Expert reads.
  const set = isDocumentSetUpload(file.name, file.type);
  const type = set ? "application/zip" : mediaTypeOf(file.name, file.type);
  const why = set ? null : unreadableReason(file.name, type);
  if (why) return Promise.reject(new Error(why));
  return new Promise<any>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `/api/agent/conversations/${encodeURIComponent(conversationId)}/files`);
    xhr.setRequestHeader("content-type", "application/octet-stream");
    xhr.setRequestHeader("x-file-name", encodeURIComponent(file.name));
    xhr.setRequestHeader("x-file-type", type);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress?.(e.loaded / e.total); };
    xhr.onload = () => {
      const body = (() => { try { return JSON.parse(xhr.responseText); } catch { return null; } })();
      if (xhr.status >= 200 && xhr.status < 300 && body?.id) resolve(body);
      else reject(new Error(body?.message ?? `The studio did not take the file (${xhr.status})`));
    };
    xhr.onerror = () => reject(new Error("The upload failed: check the connection and try again"));
    xhr.onabort = () => reject(new DOMException("Cancelled", "AbortError"));
    signal.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(file);
  });
}

/* A JSON reply, or the server's reason as an error the history view can show. */
async function json(res: Response) {
  if (res.status === 204) return undefined;
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.message ?? `The studio answered ${res.status}`);
  return body;
}

export function agentConfig(session: { realtimeUrl: string | null; token: string }): AgentClientConfig {
  return {
    createConversation: async () => (await fetch("/api/agent/conversations", { method: "POST" })).json(),
    sendMessage: async ({ conversationId, content, context, approval, resume, attachments }: any) => {
      const currentPath = context?.currentPath ?? window.location.pathname;
      const res = await fetch(`/api/agent/conversations/${conversationId}/messages`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          content,
          // The person's App Expert settings ride with each message (server/agent/settings.ts).
          context: { ...context, expert: expertContext(), oui: ouiRuntime.snapshot(), uiKnowledge: resolveKnowledge(uiKnowledge, currentPath) },
          ...(approval ? { approval } : {}),
          ...(resume ? { resume } : {}),
          ...(attachments?.length ? { attachments: attachments.map((a: { id: string }) => a.id) } : {}),
        }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(body?.message ?? `The studio answered ${res.status}`);
      return body;
    },
    // Files the person attaches: uploaded into the conversation's file area, sent by reference.
    attachments: {
      limits: STUDIO_ATTACHMENT_LIMITS,
      upload: uploadFile,
      remove: async (ref: { id: string }, { conversationId }: { conversationId: string }) => {
        await json(await fetch(`/api/agent/conversations/${encodeURIComponent(conversationId)}/files/${encodeURIComponent(ref.id)}`, { method: "DELETE" }));
      },
    },
    stopTurn: async ({ turnId }: { turnId: string }) => {
      await fetch(`/api/agent/turns/${turnId}/stop`, { method: "POST" });
    },
    // History: earlier conversations, kept by the studio server. With getConversation,
    // OUI also reopens the tab's conversation after a reload.
    listConversations: async ({ limit, offset, scopeId, status, search }: any) => {
      const q = new URLSearchParams({ limit: String(limit), offset: String(offset) });
      if (scopeId !== undefined) q.set("scopeId", scopeId ?? "");
      if (status) q.set("status", status);
      if (search) q.set("search", search);
      return json(await fetch(`/api/agent/conversations?${q}`));
    },
    getConversation: async (conversationId: string) => json(await fetch(`/api/agent/conversations/${encodeURIComponent(conversationId)}`)),
    renameConversation: async (conversationId: string, title: string | null) =>
      json(await fetch(`/api/agent/conversations/${encodeURIComponent(conversationId)}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ title }) })),
    updateConversations: async (conversationIds: string[], changes: unknown) =>
      json(await fetch("/api/agent/conversations/update", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ conversationIds, changes }) })),
    deleteConversations: async (conversationIds: string[]) => {
      await json(await fetch("/api/agent/conversations/delete", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ conversationIds }) }));
    },
    // Remembered per person (the token starts with their realtime user id), so the next person
    // to sign in on this tab doesn't try to reopen someone else's conversation.
    activeConversationKey: `ux-builder-studio.activeConversation.${session.token.split(".")[0]}`,
    grantApproval: (grant: any) => (ouiRuntime as any).grantApproval(grant),
    settledWork: { subscribe: (listener: any) => (ouiRuntime as any).onSettled(listener) },
    // The studio's own address unless the server names another: it passes /socket.io/ to OUI's realtime server.
    realtime: { url: session.realtimeUrl ?? window.location.origin, getToken: () => session.token },
    // Shown as the assistant's activity while it thinks before its first step.
    planningText: "Thinking…",
  } as unknown as AgentClientConfig;
}

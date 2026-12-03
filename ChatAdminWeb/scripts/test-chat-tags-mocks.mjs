import { createFakeMongo, COLLECTIONS as BASE } from "./test-botworker-fakemongo.mjs";

const fm = createFakeMongo({});
export const COLLECTIONS = { ...BASE, statusConversation: "status_conversation", chatTags: "chat_tags" };
export const getCollection = fm.getCollection;
export const store = fm.store;
export const serverConfig = { mongoDbName: "fake_admin", collections: COLLECTIONS };
export async function getDb() { throw new Error("fake mongo: getDb not supported"); }
export async function ensureIndexes() {}

import { MongoClient } from "mongodb";

let client;
let database;

export async function connectDatabase(uri = process.env.MONGODB_URI) {
  if (!uri) throw new Error("MONGODB_URI is not configured");
  if (database) return database;

  client = new MongoClient(uri, {
    maxPoolSize: 10,
    minPoolSize: 0,
    serverSelectionTimeoutMS: 15000,
  });
  await client.connect();
  database = client.db();
  await database.command({ ping: 1 });
  return database;
}

export function getDatabase() {
  if (!database) throw new Error("Database is not connected");
  return database;
}

export async function closeDatabase() {
  if (client) await client.close();
  client = undefined;
  database = undefined;
}

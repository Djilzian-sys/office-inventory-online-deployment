async function logActivity(client, userId, action, details = {}) {
  await client.query(
    "INSERT INTO activity_logs (user_id, action, details) VALUES ($1, $2, $3)",
    [userId, action, JSON.stringify(details)]
  );
}
module.exports = { logActivity };

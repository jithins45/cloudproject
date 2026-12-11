import { SNSClient, PublishCommand } from '@aws-sdk/client-sns';

const mockNotifications = [];
let snsClient = null;

function isMockMode() {
  return process.env.USE_MOCK_MODE !== 'false' || !process.env.SNS_TOPIC_ARN;
}

function getSnsClient() {
  if (!snsClient) {
    snsClient = new SNSClient({ region: process.env.AWS_REGION || 'ap-south-1' });
  }
  return snsClient;
}

/**
 * Send notification via AWS SNS (or record in Mock notification log when in Mock Mode).
 */
export async function sendNotification({ event, subject, message, targetRole, metadata = {} }) {
  const entry = {
    id: `NTF-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    event,
    subject,
    message,
    targetRole: targetRole || 'dispatcher',
    metadata,
    mode: isMockMode() ? 'mock' : 'aws-sns',
    sentAt: new Date().toISOString(),
  };

  if (isMockMode()) {
    mockNotifications.unshift(entry);
    if (mockNotifications.length > 100) mockNotifications.pop();
    console.log(`[MOCK SNS] [${event}] ${subject}: ${message}`);
    return entry;
  }

  const client = getSnsClient();
  const cmd = new PublishCommand({
    TopicArn: process.env.SNS_TOPIC_ARN,
    Subject: subject.slice(0, 100),
    Message: JSON.stringify({
      event,
      message,
      targetRole,
      metadata,
      sentAt: entry.sentAt,
    }),
  });

  const resp = await client.send(cmd);
  entry.snsMessageId = resp.MessageId;
  mockNotifications.unshift(entry);
  return entry;
}

export function getRecentNotifications(limit = 30) {
  return mockNotifications.slice(0, limit);
}

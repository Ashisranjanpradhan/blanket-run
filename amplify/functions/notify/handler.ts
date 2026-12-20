import { SNSClient, PublishCommand } from '@aws-sdk/client-sns';
import type { DynamoDBStreamEvent } from 'aws-lambda';
const client = new SNSClient({});
export function messages(event: DynamoDBStreamEvent, topics: Record<string, string>) {
  return event.Records.flatMap((r) => {
    const item = r.dynamodb?.NewImage;
    const pk = item?.PK?.S;
    if (r.eventName !== 'INSERT' || !pk?.startsWith('INBOX#')) return [];
    const arn = topics[pk.slice(6)];
    if (typeof arn !== 'string' || !item?.message?.S) return [];
    // Keep location, user and case details out of lock-screen notifications.
    return [
      {
        TopicArn: arn,
        Message: 'Blanket Run has an operational update. Sign in to review your alerts.',
        Subject: 'Blanket Run update',
      },
    ];
  });
}
export async function handler(event: DynamoDBStreamEvent) {
  const topics = JSON.parse(process.env.ALERT_TOPICS ?? '{}');
  for (const msg of messages(event, topics)) await client.send(new PublishCommand(msg));
}

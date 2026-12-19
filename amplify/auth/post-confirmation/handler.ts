import {
  AdminAddUserToGroupCommand,
  CognitoIdentityProviderClient,
} from '@aws-sdk/client-cognito-identity-provider';
import type { PostConfirmationTriggerHandler } from 'aws-lambda';

const client = new CognitoIdentityProviderClient({});
const DEFAULT_GROUP = 'volunteer';

/**
 * Automatically assigns every newly verified user (email+OTP or Google OAuth)
 * to the least-privileged `volunteer` group. Elevated groups (`coordinator`,
 * `admin`) can only be assigned by an existing AWS/Cognito administrator.
 */
export const handler: PostConfirmationTriggerHandler = async (event) => {
  await client.send(
    new AdminAddUserToGroupCommand({
      GroupName: DEFAULT_GROUP,
      Username: event.userName,
      UserPoolId: event.userPoolId,
    }),
  );
  return event;
};

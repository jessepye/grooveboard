// Cognito's pre sign-up trigger (infra/template.yaml, SignUpFunction): app.ts decides,
// against the user pool the event comes from. Throwing refuses the sign-up; Cognito
// passes the message on to the browser.

import {
  AdminLinkProviderForUserCommand, CognitoIdentityProviderClient, ListUsersCommand,
} from '@aws-sdk/client-cognito-identity-provider'
import type { PreSignUpTriggerEvent } from 'aws-lambda'
import { checkSignUp, type Directory } from './app'

const client = new CognitoIdentityProviderClient({})

export function poolDirectory(userPoolId: string, cognito: Pick<CognitoIdentityProviderClient, 'send'> = client): Directory {
  return {
    async usersWithEmail(email) {
      // The app only ever sends lowercase addresses without quotes (shared checks, Cognito's).
      if (/["\\]/.test(email)) return []
      const res = await cognito.send(new ListUsersCommand({ UserPoolId: userPoolId, Filter: `email = "${email}"`, Limit: 10 }))
      return (res.Users ?? []).map(u => ({
        username: u.Username ?? '',
        status: String(u.UserStatus ?? ''),
        emailVerified: u.Attributes?.some(a => a.Name === 'email_verified' && a.Value === 'true') ?? false,
      }))
    },
    async link(username, provider, providerUserId) {
      await cognito.send(new AdminLinkProviderForUserCommand({
        UserPoolId: userPoolId,
        DestinationUser: { ProviderName: 'Cognito', ProviderAttributeValue: username },
        SourceUser: { ProviderName: provider, ProviderAttributeName: 'Cognito_Subject', ProviderAttributeValue: providerUserId },
      }))
    },
  }
}

const log = (entry: Record<string, unknown>) => console.log(JSON.stringify(entry))

export const handler = async (event: PreSignUpTriggerEvent): Promise<PreSignUpTriggerEvent> => {
  await checkSignUp(
    { source: event.triggerSource, username: event.userName, attributes: event.request.userAttributes },
    poolDirectory(event.userPoolId),
    log,
  )
  return event
}

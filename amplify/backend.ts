import { notify } from './functions/notify/resource';
import * as iam from 'aws-cdk-lib/aws-iam';
import * as lambda from 'aws-cdk-lib/aws-lambda';
import * as sqs from 'aws-cdk-lib/aws-sqs';
import { SqsDlq } from 'aws-cdk-lib/aws-lambda-event-sources';
import { operations } from './functions/operations/resource';
import { defineBackend } from '@aws-amplify/backend';
import * as cloudwatch from 'aws-cdk-lib/aws-cloudwatch';
import { Duration } from 'aws-cdk-lib';
import * as apigwv2 from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpUserPoolAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as events from 'aws-cdk-lib/aws-events';
import * as targets from 'aws-cdk-lib/aws-events-targets';
import { auth } from './auth/resource';
import { expireLeases } from './functions/expire-leases/resource';
import { listBundles } from './functions/list-bundles/resource';
import { listNeeds } from './functions/list-needs/resource';
import { listPoints } from './functions/list-points/resource';

const backend = defineBackend({
  auth,
  operations,
  notify,
  listPoints,
  listBundles,
  listNeeds,
  expireLeases,
});

const apiStack = backend.createStack('api');

const table = new dynamodb.Table(apiStack, 'BlanketRunTable', {
  partitionKey: { name: 'PK', type: dynamodb.AttributeType.STRING },
  sortKey: { name: 'SK', type: dynamodb.AttributeType.STRING },
  billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
  stream: dynamodb.StreamViewType.NEW_IMAGE,
  timeToLiveAttribute: 'ttl',
});

table.addGlobalSecondaryIndex({
  indexName: 'GSI1',
  partitionKey: { name: 'GSI1PK', type: dynamodb.AttributeType.STRING },
  sortKey: { name: 'GSI1SK', type: dynamodb.AttributeType.STRING },
});

const readOnlyFunctions = [backend.listPoints, backend.listBundles, backend.listNeeds];

const readWriteFunctions = [backend.operations, backend.expireLeases];

const allFunctions = [...readOnlyFunctions, ...readWriteFunctions];

for (const fn of readOnlyFunctions) {
  fn.addEnvironment('TABLE_NAME', table.tableName);
  table.grantReadData(fn.resources.lambda);
}

for (const fn of readWriteFunctions) {
  fn.addEnvironment('TABLE_NAME', table.tableName);
  table.grantReadWriteData(fn.resources.lambda);
}

if (process.env.LEASE_MINUTES)
  backend.operations.addEnvironment('LEASE_MINUTES', process.env.LEASE_MINUTES);

if (process.env.REQUIRE_HANDOVER_CODE === 'true')
  backend.operations.addEnvironment('REQUIRE_HANDOVER_CODE', 'true');
if (process.env.SAM_MODEL_ID) {
  const model = process.env.SAM_MODEL_ID;
  if (!/^[a-zA-Z0-9.:-]+$/.test(model)) throw new Error('Use a regional Bedrock foundation model ID.');
  backend.operations.addEnvironment('SAM_MODEL_ID', model);
  backend.operations.resources.lambda.addToRolePolicy(
    new iam.PolicyStatement({
      actions: ['bedrock:InvokeModel'],
      resources: [
        apiStack.formatArn({
          service: 'bedrock',
          account: '',
          resource: 'foundation-model',
          resourceName: model,
        }),
      ],
    }),
  );
}
if (process.env.ALERT_TOPICS) {
  const topics = JSON.parse(process.env.ALERT_TOPICS) as Record<string, string>;
  const arns = Object.values(topics);
  if (!arns.length || arns.some((a) => !/^arn:aws:sns:[a-z0-9-]+:\d{12}:[A-Za-z0-9_-]+$/.test(a)))
    throw new Error('Expected standard SNS topic ARNs');
  const fn = backend.notify.resources.lambda;
  backend.notify.addEnvironment('ALERT_TOPICS', JSON.stringify(topics));
  fn.addToRolePolicy(new iam.PolicyStatement({ actions: ['sns:Publish'], resources: arns }));
  table.grantStreamRead(fn);
  const queue = new sqs.Queue(apiStack, 'NotificationFailures');
  new lambda.EventSourceMapping(apiStack, 'NoticeStream', {
    target: fn,
    eventSourceArn: table.tableStreamArn,
    startingPosition: lambda.StartingPosition.LATEST,
    batchSize: 1,
    retryAttempts: 3,
    onFailure: new SqsDlq(queue),
    filters: [
      lambda.FilterCriteria.filter({
        eventName: ['INSERT'],
        dynamodb: { NewImage: { PK: { S: [{ prefix: 'INBOX#' }] } } },
      }),
    ],
  });
}
const allowedOrigins = process.env.ALLOWED_ORIGIN
  ? process.env.ALLOWED_ORIGIN.split(',')
      .map((o) => o.trim())
      .filter(Boolean)
  : ['*'];

const httpApi = new apigwv2.HttpApi(apiStack, 'BlanketRunHttpApi', {
  apiName: 'BlanketRunApi',
  corsPreflight: {
    allowOrigins: allowedOrigins,
    allowMethods: [
      apigwv2.CorsHttpMethod.GET,
      apigwv2.CorsHttpMethod.POST,
      apigwv2.CorsHttpMethod.OPTIONS,
    ],
    allowHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key'],
    maxAge: Duration.hours(1),
  },
});

const defaultStage = httpApi.defaultStage?.node.defaultChild as apigwv2.CfnStage | undefined;
if (defaultStage) {
  defaultStage.defaultRouteSettings = {
    throttlingRateLimit: 50,
    throttlingBurstLimit: 100,
  };
}

const jwtAuthorizer = new HttpUserPoolAuthorizer(
  'CognitoJwtAuthorizer',
  backend.auth.resources.userPool,
  {
    userPoolClients: [backend.auth.resources.userPoolClient],
  },
);

const routes: Array<{
  path: string;
  methods: apigwv2.HttpMethod[];
  id: string;
  fn: (typeof allFunctions)[number];
  protected: boolean;
}> = [
  {
    path: '/points',
    methods: [apigwv2.HttpMethod.GET],
    id: 'ListPoints',
    fn: backend.listPoints,
    protected: false,
  },
  {
    path: '/points/{id}/bundles',
    methods: [apigwv2.HttpMethod.GET],
    id: 'ListBundles',
    fn: backend.listBundles,
    protected: false,
  },
  {
    path: '/me/points/{id}/bundles',
    methods: [apigwv2.HttpMethod.GET],
    id: 'ListBundlesAuth',
    fn: backend.operations,
    protected: true,
  },
  {
    path: '/needs',
    methods: [apigwv2.HttpMethod.GET],
    id: 'ListNeeds',
    fn: backend.listNeeds,
    protected: false,
  },
  {
    path: '/shelters/needs',
    methods: [apigwv2.HttpMethod.GET],
    id: 'ListNeedsAuth',
    fn: backend.operations,
    protected: true,
  },
  {
    path: '/bundles/{id}/claim',
    methods: [apigwv2.HttpMethod.POST],
    id: 'ClaimBundle',
    fn: backend.operations,
    protected: true,
  },
  {
    path: '/claims/{bundleId}/release',
    methods: [apigwv2.HttpMethod.POST],
    id: 'ReleaseClaim',
    fn: backend.operations,
    protected: true,
  },
  {
    path: '/claims/{bundleId}/extend',
    methods: [apigwv2.HttpMethod.POST],
    id: 'ExtendLease',
    fn: backend.operations,
    protected: true,
  },
  {
    path: '/reports',
    methods: [apigwv2.HttpMethod.GET],
    id: 'Reports',
    fn: backend.operations,
    protected: true,
  },
  {
    path: '/workspace',
    methods: [apigwv2.HttpMethod.GET],
    id: 'Workspace',
    fn: backend.operations,
    protected: true,
  },
  {
    path: '/actions/{action}',
    methods: [apigwv2.HttpMethod.POST],
    id: 'Action',
    fn: backend.operations,
    protected: true,
  },
  {
    path: '/me/route',
    methods: [apigwv2.HttpMethod.GET],
    id: 'GetMyRoute',
    fn: backend.operations,
    protected: true,
  },
  {
    path: '/events',
    methods: [apigwv2.HttpMethod.GET],
    id: 'ListEvents',
    fn: backend.operations,
    protected: true,
  },
];

for (const route of routes) {
  httpApi.addRoutes({
    path: route.path,
    methods: route.methods,
    integration: new HttpLambdaIntegration(route.id, route.fn.resources.lambda),
    authorizer: route.protected ? jwtAuthorizer : undefined,
  });
}

new events.Rule(apiStack, 'ExpireLeasesSchedule', {
  schedule: events.Schedule.rate(Duration.minutes(5)),
  targets: [new targets.LambdaFunction(backend.expireLeases.resources.lambda)],
});

for (const [label, fn] of [
  ['Operations', backend.operations],
  ['Expiry', backend.expireLeases],
] as const) {
  new cloudwatch.Alarm(apiStack, label + 'Errors', {
    metric: fn.resources.lambda.metricErrors({ period: Duration.minutes(5), statistic: 'Sum' }),
    threshold: 1,
    evaluationPeriods: 1,
    treatMissingData: cloudwatch.TreatMissingData.NOT_BREACHING,
  });
}

backend.addOutput({
  custom: {
    apiUrl: httpApi.apiEndpoint,
    tableName: table.tableName,
  },
});

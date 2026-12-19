import { defineBackend } from '@aws-amplify/backend';
import { Duration } from 'aws-cdk-lib';
import * as apigwv2 from 'aws-cdk-lib/aws-apigatewayv2';
import { HttpUserPoolAuthorizer } from 'aws-cdk-lib/aws-apigatewayv2-authorizers';
import { HttpLambdaIntegration } from 'aws-cdk-lib/aws-apigatewayv2-integrations';
import * as dynamodb from 'aws-cdk-lib/aws-dynamodb';
import * as events from 'aws-cdk-lib/aws-events';
import * as targets from 'aws-cdk-lib/aws-events-targets';
import { auth } from './auth/resource';
import { claimBundle } from './functions/claim-bundle/resource';
import { createRoute } from './functions/create-route/resource';
import { deliverStop } from './functions/deliver-stop/resource';
import { expireLeases } from './functions/expire-leases/resource';
import { extendLease } from './functions/extend-lease/resource';
import { getMyRoute } from './functions/get-my-route/resource';
import { listBundles } from './functions/list-bundles/resource';
import { listEvents } from './functions/list-events/resource';
import { listNeeds } from './functions/list-needs/resource';
import { listPoints } from './functions/list-points/resource';
import { releaseClaim } from './functions/release-claim/resource';

const backend = defineBackend({
  auth,
  listPoints,
  listBundles,
  listNeeds,
  listEvents,
  claimBundle,
  releaseClaim,
  extendLease,
  createRoute,
  deliverStop,
  getMyRoute,
  expireLeases,
});

const apiStack = backend.createStack('api');

const table = new dynamodb.Table(apiStack, 'BlanketRunTable', {
  partitionKey: { name: 'PK', type: dynamodb.AttributeType.STRING },
  sortKey: { name: 'SK', type: dynamodb.AttributeType.STRING },
  billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
  timeToLiveAttribute: 'ttl',
});

table.addGlobalSecondaryIndex({
  indexName: 'GSI1',
  partitionKey: { name: 'GSI1PK', type: dynamodb.AttributeType.STRING },
  sortKey: { name: 'GSI1SK', type: dynamodb.AttributeType.STRING },
});

const readOnlyFunctions = [
  backend.listPoints,
  backend.listBundles,
  backend.listNeeds,
  backend.listEvents,
  backend.getMyRoute,
];

const readWriteFunctions = [
  backend.claimBundle,
  backend.releaseClaim,
  backend.extendLease,
  backend.createRoute,
  backend.deliverStop,
  backend.expireLeases,
];

const allFunctions = [...readOnlyFunctions, ...readWriteFunctions];

for (const fn of readOnlyFunctions) {
  fn.addEnvironment('TABLE_NAME', table.tableName);
  table.grantReadData(fn.resources.lambda);
}

for (const fn of readWriteFunctions) {
  fn.addEnvironment('TABLE_NAME', table.tableName);
  table.grantReadWriteData(fn.resources.lambda);
}

const leaseMinutes = process.env.LEASE_MINUTES ?? '45';
backend.claimBundle.addEnvironment('LEASE_MINUTES', leaseMinutes);
backend.extendLease.addEnvironment('LEASE_MINUTES', leaseMinutes);

const allowedOrigins = process.env.ALLOWED_ORIGIN
  ? process.env.ALLOWED_ORIGIN.split(',').map((o) => o.trim()).filter(Boolean)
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

const defaultStage = httpApi.defaultStage?.node.defaultChild as
  | apigwv2.CfnStage
  | undefined;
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
    fn: backend.listBundles,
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
    fn: backend.listNeeds,
    protected: true,
  },
  {
    path: '/bundles/{id}/claim',
    methods: [apigwv2.HttpMethod.POST],
    id: 'ClaimBundle',
    fn: backend.claimBundle,
    protected: true,
  },
  {
    path: '/claims/{bundleId}/release',
    methods: [apigwv2.HttpMethod.POST],
    id: 'ReleaseClaim',
    fn: backend.releaseClaim,
    protected: true,
  },
  {
    path: '/claims/{bundleId}/extend',
    methods: [apigwv2.HttpMethod.POST],
    id: 'ExtendLease',
    fn: backend.extendLease,
    protected: true,
  },
  {
    path: '/routes',
    methods: [apigwv2.HttpMethod.POST],
    id: 'CreateRoute',
    fn: backend.createRoute,
    protected: true,
  },
  {
    path: '/routes/{id}/stops/{stopId}/deliver',
    methods: [apigwv2.HttpMethod.POST],
    id: 'DeliverStop',
    fn: backend.deliverStop,
    protected: true,
  },
  {
    path: '/me/route',
    methods: [apigwv2.HttpMethod.GET],
    id: 'GetMyRoute',
    fn: backend.getMyRoute,
    protected: true,
  },
  {
    path: '/events',
    methods: [apigwv2.HttpMethod.GET],
    id: 'ListEvents',
    fn: backend.listEvents,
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

backend.addOutput({
  custom: {
    apiUrl: httpApi.apiEndpoint,
    tableName: table.tableName,
  },
});

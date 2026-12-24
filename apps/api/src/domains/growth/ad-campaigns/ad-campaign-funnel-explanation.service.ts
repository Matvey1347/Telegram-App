import {
  BadGatewayException,
  BadRequestException,
  Injectable,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { AdFunnelExplanation } from '@telegram-system/shared';
import { WorkspaceService } from '../../../common/workspace.service';
import { AiGateway } from '../../operations/ai/ai-gateway';
import {
  UNTRUSTED_DATA_RULE,
  wrapUntrusted,
} from '../../operations/ai/untrusted-content';
import { AdCampaignsService } from './ad-campaigns.service';

/** Keeps the prompt inside the category input limit. */
const MAX_LINKS = 20;

const INSTRUCTIONS =
  'You explain a Telegram advertising funnel: views -> join requests (approved and pending) -> subscribers -> retained after 7 days. ' +
  'All numbers, rates (shares 0..1), targets and the losing step are already computed: never recalculate or invent numbers. ' +
  'In "explanation" say in at most 4 sentences where subscribers are lost, for the campaign and for notable links. ' +
  'In "hypotheses" give up to 4 short testable ideas to improve the losing step. ' +
  'A step or link with insufficient_data must not be judged. Invite links have no views. ' +
  UNTRUSTED_DATA_RULE;

/** LLM text over the algorithmic funnel; nothing it returns feeds any calculation. */
@Injectable()
export class AdCampaignFunnelExplanationService {
  constructor(
    private readonly campaigns: AdCampaignsService,
    private readonly workspaces: WorkspaceService,
    private readonly gateway: AiGateway,
  ) {}

  async explain(
    userId: string,
    campaignId: string,
  ): Promise<AdFunnelExplanation> {
    const workspaceId = await this.workspaces.resolveWorkspaceIdForUser(userId);
    const { analytics } = await this.campaigns.findOne(userId, campaignId);
    // Only links with enough data may be judged, so only they are sent.
    const links = analytics.linkFunnels
      .filter((l) => l.bottleneck.status !== 'insufficient_data')
      .slice(0, MAX_LINKS);
    if (analytics.bottleneck.status === 'insufficient_data' && !links.length)
      throw new BadRequestException('AD_FUNNEL_INSUFFICIENT_DATA');
    const response = await this.gateway.execute({
      userId,
      workspaceId,
      category: 'AD_FUNNEL_ANALYSIS',
      operationId: `${new Date().toISOString().slice(0, 10)}:${randomUUID()}`,
      mode: 'MANUAL',
      businessObjectId: campaignId,
      instructions: INSTRUCTIONS,
      // Link names come from Telegram, so the whole payload is quoted data.
      input: wrapUntrusted(
        'ad_funnel',
        JSON.stringify({
          campaign: {
            views: analytics.funnel.views,
            bottleneck: analytics.bottleneck,
          },
          links,
        }),
      ),
    });
    if (response.operation.status !== 'SUCCEEDED' || !response.result)
      throw new BadGatewayException('AD_FUNNEL_EXPLANATION_FAILED');
    return response.result as AdFunnelExplanation;
  }
}

"use client";

import { useCallback } from "react";
import type { QueryClient } from "@tanstack/react-query";
import type { TelegramAdSale, TelegramNativeRescheduleOperation } from "@telegram-system/shared";
import { telegramAdSalesApi } from "@/lib/api";
import { assertActiveRequestScope, type ApiRequestScope } from "@/lib/http/api-client";
import { invalidateTelegramAdSalesDerivedQueries, telegramAdSalesKeys } from "@/lib/features/growth/telegram-ad-sales-query";
import { useDurableImportOperation } from "@/components/features/telegram/telegram/use-durable-import-operation";
import { reconcileScopedAdSale, readScopedAdSale } from "./use-scoped-ad-sale-detail";
import type { nativeSchedulePlacementEdit } from "./ad-sales-placement-edit-command";

type Input = NonNullable<ReturnType<typeof nativeSchedulePlacementEdit>>;

function hasVerifiedProjection(sale: TelegramAdSale | null, receipt: TelegramNativeRescheduleOperation) {
  if (!sale || receipt.adPlacement?.saleId !== sale.id || !receipt.adPlacement.resultRevision || !receipt.resultRevision) return false;
  const placement = sale.placements.find(item => item.id === receipt.adPlacement?.placementId);
  if (!placement || placement.managedPostId !== receipt.postId || !placement.managedPost?.updatedAt) return false;
  const placementVersion = Date.parse(placement.updatedAt);
  const receiptVersion = Date.parse(receipt.adPlacement.resultRevision);
  const postVersion = Date.parse(placement.managedPost.updatedAt);
  if (!(placementVersion >= receiptVersion && postVersion >= Date.parse(receipt.resultRevision))) return false;
  if (placementVersion > receiptVersion) return true;
  const scheduledAt = Date.parse(receipt.scheduledAt);
  return Date.parse(placement.scheduledAt) === scheduledAt && Date.parse(placement.managedPost.scheduledAt ?? "") === scheduledAt;
}

export function useAdSalesNativeReschedule(scope:ApiRequestScope,saleId:string,client:QueryClient,sale:TelegramAdSale|null,open:boolean) {
  const listKeyFor=useCallback((workspaceId:string,actorId:string)=>telegramAdSalesKeys.nativeReschedules(saleId,workspaceId,actorId),[saleId]);
  const applyReceipt=async(receipt:TelegramNativeRescheduleOperation)=>{
    if (receipt.status!=="SUCCESS" || receipt.adPlacement?.saleId!==saleId || !receipt.adPlacement.resultRevision || !receipt.resultRevision) throw new Error("Advertising schedule receipt does not match the deal.");
    assertActiveRequestScope(scope);
    const fresh=await readScopedAdSale(scope,saleId);
    assertActiveRequestScope(scope);
    if (!hasVerifiedProjection(fresh, receipt)) throw new Error("Could not verify the accepted placement schedule.");
    reconcileScopedAdSale(client,scope,fresh);
    await invalidateTelegramAdSalesDerivedQueries(client,{availability:true,channelSummaries:true,publicationCalendar:true,channelIds:[receipt.channelId]});
  };
  const job=useDurableImportOperation<TelegramNativeRescheduleOperation,Input>({
    open,requestScope:scope,listKeyFor,
    operationApi:{
      list:(request,signal)=>telegramAdSalesApi.listPlacementNativeReschedules(request,saleId,signal),
      detail:(request,id,signal)=>telegramAdSalesApi.getPlacementNativeReschedule(request,saleId,id,signal),
      admit:(request,{placementId,channelId,postId,...input},clientCommandId)=>telegramAdSalesApi.admitPlacementNativeReschedule(request,saleId,placementId,channelId,postId,{...input,clientCommandId}),
      cancel:(request,id)=>telegramAdSalesApi.cancelPlacementNativeReschedule(request,saleId,id),
      commandKey:(workspaceId,actorId,input)=>JSON.stringify(["ad-placement-native-reschedule",workspaceId,actorId,saleId,input.placementId,input.channelId,input.postId,input.scheduledAt,input.originalScheduledAt,input.expectedRevision,input.expectedPlacementRevision,input.originalPlacementScheduledAt]),
      recoveredCommand:(receipt)=>receipt.adPlacement ? {clientCommandId:receipt.clientCommandId,input:{placementId:receipt.adPlacement.placementId,channelId:receipt.channelId,postId:receipt.postId,scheduledAt:receipt.scheduledAt,originalScheduledAt:receipt.originalScheduledAt,expectedRevision:receipt.expectedRevision,expectedPlacementRevision:receipt.adPlacement.expectedRevision,originalPlacementScheduledAt:receipt.adPlacement.originalScheduledAt}} : undefined,
      hasAppliedItems:receipt=>receipt.status==="SUCCESS",expiredCode:"TELEGRAM_NATIVE_RESCHEDULE_COMMAND_EXPIRED",
    },
    onApplied:applyReceipt,
  });
  const receipt=job.operation;
  const projectionPending = Boolean(receipt?.status === "SUCCESS" && !hasVerifiedProjection(sale, receipt));
  return {...job,projectionPending,refresh:()=>{if (projectionPending&&receipt) void applyReceipt(receipt).catch(()=>undefined);else job.refresh();},blocked:job.anyActive||job.operations.some(op=>op.status==="UNKNOWN")||projectionPending||job.actionError};
}

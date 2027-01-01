import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef } from 'react';
import { useAuth } from '../providers/AuthProvider';
import { apiClient } from '../services/apiClient';
import { sellableKey, unitAndRate, type SellableItem } from './useSellableItems';

type RateOf = (item: SellableItem, loose: boolean) => { unit: string; unitPrice: string };

/** Gives the rate a line should have now; a rate that somebody typed stays. */
export type NewRate = (item: SellableItem, loose: boolean, current: string) => string;

/**
 * The unit and rate a line starts with for this customer: their own rate from a price list, else the
 * selling price. When another customer is chosen, `reprice` is called for the lines already there.
 */
export function useCustomerRates(customerId: string, reprice: (newRate: NewRate) => void): RateOf {
  const { activeOrg } = useAuth();
  const ratesQ = useQuery({
    queryKey: ['price-lists', 'rates', activeOrg?.organizationId, customerId],
    queryFn: () =>
      apiClient.get<{ items: Array<{ productId: string; variantId: string | null; rate: string }> }>(
        `/price-lists/rates/${customerId}`,
      ),
    enabled: Boolean(customerId),
  });
  const items = customerId ? ratesQ.data?.items : undefined;

  const rateOf = useMemo<RateOf>(() => {
    if (!items?.length) return unitAndRate;
    const own = new Map(items.map((r) => [sellableKey(r.productId, r.variantId), Number(r.rate)]));
    return (item, loose) => {
      const usual = unitAndRate(item, loose);
      const rate = own.get(item.key) ?? own.get(item.productId);
      if (!rate) return usual;
      const forUnit = loose ? rate / (item.piecesPerUnit || 1) : rate;
      return { ...usual, unitPrice: String(Number(forUnit.toFixed(2))) };
    };
  }, [items]);

  const shown = useRef(rateOf);
  useEffect(() => {
    const before = shown.current;
    if (before === rateOf) return;
    shown.current = rateOf;
    reprice((item, loose, current) =>
      current === before(item, loose).unitPrice ? rateOf(item, loose).unitPrice : current,
    );
  }, [rateOf, reprice]);

  return rateOf;
}

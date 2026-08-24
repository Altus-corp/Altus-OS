import { ReceiptIndianRupee } from "lucide-react";
import { requireAdmin } from "@/lib/auth/current";
import { AdminSection } from "@/components/admin/ui/section-shell";
import { BillingSettingsTabs } from "@/components/admin/billing-settings-tabs";
import {
  listBillingCodes,
  listBillingEntities,
  listSacCodes,
  listServiceCatalogue,
} from "@/lib/queries/billing-masters";

/**
 * Admin Panel → Billing settings.
 *
 * Everything the Billing module reads but never lets an operator change from
 * inside the module itself: number codes, issuing entities, SAC codes and the
 * service catalogue. All four lists load INACTIVE rows too — an admin screen
 * whose only way to reactivate something is to already be able to see it.
 */
export const dynamic = "force-dynamic";

export default async function BillingSettingsPage() {
  await requireAdmin();

  const [codes, entities, sacCodes, services] = await Promise.all([
    listBillingCodes(true),
    listBillingEntities(true),
    listSacCodes(true),
    listServiceCatalogue(true),
  ]);

  const activeCodes = codes.filter((c) => c.isActive).length;

  return (
    <AdminSection
      eyebrow="Admin · Billing"
      title="Billing settings"
      subtitle="Invoice number codes, issuing entities, SAC codes and the service catalogue"
      icon={ReceiptIndianRupee}
      stats={[
        { label: "Codes", value: codes.length },
        { label: "Active codes", value: activeCodes, tone: "green" },
        { label: "Entities", value: entities.length },
        { label: "Services", value: services.length },
      ]}
    >
      <BillingSettingsTabs
        codes={codes}
        entities={entities}
        sacCodes={sacCodes}
        services={services}
      />
    </AdminSection>
  );
}

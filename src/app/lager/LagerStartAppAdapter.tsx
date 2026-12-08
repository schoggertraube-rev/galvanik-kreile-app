import { leseLagerBestandslisteAction } from "@/app/actions/lager.actions";
import { leseLagerInventurZaehllisteAction, leseOffeneLagerInventurenAction } from "@/app/actions/lager-inventur.actions";
import { liesLagerV20Stand } from "@/modules/lager/public";
import { LagerAppAdapter } from "./LagerAppAdapter";

export async function LagerStartAppAdapter() {
  const stand = await liesLagerV20Stand({
    bestand: leseLagerBestandslisteAction,
    offeneInventuren: leseOffeneLagerInventurenAction,
    zaehlliste: leseLagerInventurZaehllisteAction,
  });
  if (!stand.ok) return <p role="alert">{stand.message}</p>;
  return <LagerAppAdapter initial={stand.data} />;
}

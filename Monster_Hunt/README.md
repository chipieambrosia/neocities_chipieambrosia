# Monster Hunt dolgozatfelület

Különálló, statikus felület a Caerusia alkalmazástól. A HTML a Neocities tárhelyre kerül, az eredmények és a tesztek a meglévő Supabase-projektben tárolódnak.

## Használat

1. Nyisd meg a tanári oldalt: https://chipieambrosia.neocities.org/Monster_Hunt/
2. Első alkalommal a Google-fiókod e-mail-címével hozz létre tanári fiókot, majd erősítsd meg az e-mail-címet. Később ugyanitt lépj be.
3. Illeszd be a Duel List táblázat linkjét, kattints a lista betöltésére, válaszd ki a lapfület és a szavakat.
4. Add meg a dolgozat nevét és a csoportot; szükség esetén tölts fel GIF-et, majd hozd létre a dolgozatot.
5. Másold ki a diáklinket és küldd el a csoportnak. A tanári archívumban később megtekinthetők a beküldések és javíthatók a pontok.

A teszt rögzítéskor a szólistát elmentjük, ezért a forráslap későbbi módosítása nem írja át a már létrehozott tesztet. Az automatikus javítás kis- és nagybetűtől független; a BLOCK mezőben perjellel elválasztott változatokat elfogadja. A diák csak az összpontot látja. A szerkesztési link privát tokennel védi a beküldést.

## Adatvédelem és backend

Az adatbázis mh_* táblákat használ, RLS engedélyezve van, a táblákhoz az anon és authenticated szerepkörök közvetlen hozzáférése vissza van vonva. A böngésző csak a publishable kulcsot tartalmazza; a service-role kulcs kizárólag az Edge Function szerveroldali környezetében marad.

- Migráció: supabase/migrations/202612030001_monster_hunt.sql
- API: supabase/functions/monster-hunt-api/index.ts
- Duel List beolvasás: a meglévő duel-sheets Edge Function

A Neocitiesre feltöltést a repository GitHub Actions munkafolyamata végzi. A meglévő Project 4 oldal feltöltése változatlanul megmaradt.
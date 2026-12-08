/**
 * Thai public holidays seeded into the default business calendar (docs/03-data-model.md §6).
 * Source: Bank of Thailand financial-institution holidays (what most offices follow), with
 * substitution days. Regional and special one-off closures are left out. Admins must review the
 * list each year; add next year's list here once the Bank of Thailand publishes it.
 */
export const THAI_HOLIDAYS: Readonly<Record<number, readonly (readonly [string, string])[]>> = {
  2026: [
    ['2026-01-01', "New Year's Day"],
    ['2026-03-03', 'Makha Bucha Day'],
    ['2026-04-06', 'Chakri Memorial Day'],
    ['2026-04-13', 'Songkran Festival'],
    ['2026-04-14', 'Songkran Festival'],
    ['2026-04-15', 'Songkran Festival'],
    ['2026-05-01', 'National Labour Day'],
    ['2026-05-04', 'Coronation Day'],
    ['2026-06-01', 'Substitution for Visakha Bucha Day'],
    ['2026-06-03', "H.M. Queen Suthida's Birthday"],
    ['2026-07-28', "H.M. King's Birthday"],
    ['2026-07-29', 'Asarnha Bucha Day'],
    ['2026-08-12', "H.M. Queen Sirikit The Queen Mother's Birthday / Mother's Day"],
    ['2026-10-13', 'Navamindra Maharaj Day'],
    ['2026-10-23', 'Chulalongkorn Day'],
    ['2026-12-07', "Substitution for H.M. King Bhumibol's Birthday / Father's Day"],
    ['2026-12-10', 'Constitution Day'],
    ['2026-12-31', "New Year's Eve"],
  ],
  2027: [
    ['2027-01-01', "New Year's Day"],
    ['2027-02-22', 'Substitution for Makha Bucha Day'],
    ['2027-04-06', 'Chakri Memorial Day'],
    ['2027-04-13', 'Songkran Festival'],
    ['2027-04-14', 'Songkran Festival'],
    ['2027-04-15', 'Songkran Festival'],
    ['2027-05-03', 'Substitution for National Labour Day'],
    ['2027-05-04', 'Coronation Day'],
    ['2027-05-20', 'Visakha Bucha Day'],
    ['2027-06-03', "H.M. Queen Suthida's Birthday"],
    ['2027-07-19', 'Substitution for Asarnha Bucha Day'],
    ['2027-07-28', "H.M. King's Birthday"],
    ['2027-08-12', "H.M. Queen Sirikit The Queen Mother's Birthday / Mother's Day"],
    ['2027-10-13', 'Navamindra Maharaj Day'],
    ['2027-10-25', 'Substitution for Chulalongkorn Day'],
    ['2027-12-06', "Substitution for H.M. King Bhumibol's Birthday / Father's Day"],
    ['2027-12-10', 'Constitution Day'],
    ['2027-12-31', "New Year's Eve"],
  ],
};

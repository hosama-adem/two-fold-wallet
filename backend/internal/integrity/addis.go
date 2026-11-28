package integrity

import "time"

// addisLocation is Ethiopia's civil calendar for settlement day windows (PRD §12.1).
var addisLocation = mustLoadLocation("Africa/Addis_Ababa")

func mustLoadLocation(name string) *time.Location {
	loc, err := time.LoadLocation(name)
	if err != nil {
		return time.FixedZone("EAT", 3*60*60)
	}
	return loc
}

// dayWindowAddis returns [start, end) for the Addis Ababa calendar day containing at.
func dayWindowAddis(at time.Time) (start, end time.Time) {
	local := at.In(addisLocation)
	start = time.Date(local.Year(), local.Month(), local.Day(), 0, 0, 0, 0, addisLocation)
	end = start.AddDate(0, 0, 1)
	return start, end
}

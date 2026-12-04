package admin

import "slices"

// Role is a staff job. Each role holds only the permissions its job needs.
type Role string

const (
	RoleSupport    Role = "support"
	RoleCompliance Role = "compliance"
	RoleFinance    Role = "finance"
	RoleAdmin      Role = "admin"
)

// Permission is one thing a staff member may do in the console.
type Permission string

const (
	PermUsersRead          Permission = "users.read"
	PermKYCReview          Permission = "kyc.review"
	PermUsersFreeze        Permission = "users.freeze"
	PermLedgerRead         Permission = "ledger.read"
	PermReportsRead        Permission = "reports.read"
	PermAdjustmentsDraft   Permission = "adjustments.draft"
	PermAdjustmentsApprove Permission = "adjustments.approve"
	PermStaffManage        Permission = "staff.manage"
	PermAuditRead          Permission = "audit.read"
	PermRiskReview         Permission = "risk.review"
)

// rolePermissions is the whole access policy. Admin manages staff and reads
// the audit trail; it does not inherit every other job.
var rolePermissions = map[Role][]Permission{
	RoleSupport:    {PermUsersRead},
	RoleCompliance: {PermUsersRead, PermKYCReview, PermUsersFreeze, PermAuditRead, PermRiskReview},
	RoleFinance:    {PermLedgerRead, PermReportsRead, PermAdjustmentsDraft, PermAdjustmentsApprove},
	RoleAdmin:      {PermUsersRead, PermStaffManage, PermAuditRead},
}

// Roles lists every role in display order.
func Roles() []Role {
	return []Role{RoleSupport, RoleCompliance, RoleFinance, RoleAdmin}
}

// ParseRole accepts a known role name.
func ParseRole(s string) (Role, bool) {
	r := Role(s)
	_, ok := rolePermissions[r]
	return r, ok
}

// Permissions returns a copy of the role's permissions.
func (r Role) Permissions() []Permission {
	return slices.Clone(rolePermissions[r])
}

// Can reports whether the role holds p. Unknown roles hold nothing.
func (r Role) Can(p Permission) bool {
	return slices.Contains(rolePermissions[r], p)
}

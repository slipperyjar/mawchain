package types

import "cosmossdk.io/errors"

// x/names errors (01 §14): codespace "names", codes start at 2.
var (
	ErrInvalidName    = errors.Register(ModuleName, 2, "invalid name")
	ErrNameTaken      = errors.Register(ModuleName, 3, "name is taken")
	ErrNameNotFound   = errors.Register(ModuleName, 4, "name not found")
	ErrNameExpired    = errors.Register(ModuleName, 5, "name expired")
	ErrUnauthorized   = errors.Register(ModuleName, 6, "unauthorized")
	ErrInvalidYears   = errors.Register(ModuleName, 7, "invalid number of years")
	ErrInvalidRecords = errors.Register(ModuleName, 8, "invalid records")
	ErrInvalidAddress = errors.Register(ModuleName, 9, "invalid address")
	ErrInvalidParams  = errors.Register(ModuleName, 10, "invalid params")
)

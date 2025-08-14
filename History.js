const mongoose = require("mongoose");

const historySchema = new mongoose.Schema({
    personName: String,
    pickedAt: Date,
    month: String // e.g. "2025-8"
});

module.exports = mongoose.model("History", historySchema);